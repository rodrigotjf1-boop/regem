import { CNPJ, pixDeCobranca } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import { contaDeConsumo, PIN, PIN_ERRADO } from '../contas-a-pagar/contas-pg.teste-spec';
import { FRASES_DO_PAPEL_DE_SAUDE } from '../vencimentos/leitura-do-papel';
import { TEXTOS_DA_AGENDA_NA_CONVERSA as T } from './mister-agenda';
import { as, botao, montarAgendaNoMister, titulos, URL_PG, type CasaDaAgenda, type Dita } from './mister-agenda-pg.teste-spec';
import { marcaDaEmpresa } from './mister-avisos-agenda';
import { instrucoesDaFotoDoMister } from './mister-midia.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AGENDA DE IMPOSTOS NA CONVERSA DO MISTER, com o banco de verdade (fase O3): a guia pela foto e pelo PDF, o PIN, a pergunta ao contador, o
// "Eu cuido", o caixa e os lembretes. A agenda, as contas a pagar, os documentos e as propostas são os serviços de verdade; de mentira, só o
// WhatsApp e a IA. O que se prova: nada é pago, a guia só entra nas contas com o PIN de quem pediu, e a mesma guia é uma só na tela e aqui.

jest.setTimeout(120_000);

(URL_PG ? describe : describe.skip)('a agenda de impostos na conversa do Mister (Postgres)', () => {
  const m = montarAgendaNoMister('agenda_conversa');
  const { q, ia, whatsapp, guardados } = m;
  const { guias, leitura, contador } = m.agenda;

  const DAS = 'das.2026-11.empresa';
  const FGTS = 'fgts.2026-11.empresa';
  const codigoDoDas = (centavos = 1_486_235): string => contaDeConsumo({ segmento: 5, empresa: '0328', centavos }).linhaDigitavel;
  /** O que a IA leu no DAS de novembro. */
  const LIDA = {
    especie: 'guia', tipo: 'das', mes: '2026-11', documento: '12.345.678/0001-95', quemRecebe: 'Receita Federal do Brasil', vencimento: '2026-12-21', valor: '14.862,35', linhaDigitavel: codigoDoDas(), pixCopiaECola: '',
  };
  const DO_FGTS = { ...LIDA, tipo: 'fgts', vencimento: '2026-12-18', valor: '4.932,80', linhaDigitavel: '', pixCopiaECola: pixDeCobranca('pix.exemplo.gov.br/v2/abc', 493_280, 'FGTS DIGITAL') };
  const DE_OUTUBRO = { ...LIDA, mes: '2026-10', vencimento: '2026-11-23', linhaDigitavel: codigoDoDas(1_390_410), valor: '13.904,10' };

  beforeAll(() => m.subir(), 240_000);
  afterAll(() => m.descer(), 60_000);
  beforeEach(() => {
    m.relogio(as('2026-12-16', '10:00'));
    Object.assign(ia, { geral: m.visto('guia'), guia: LIDA, documento: {}, espera: null });
    for (const lista of [ia.passos, ia.pedidos, guardados, whatsapp.mandadas]) lista.length = 0;
    whatsapp.recusa = null;
    m.conexao.qr = false;
    m.daAgenda.demoraMs = 12_000;
    process.env.AGENDA_OBRIGACOES = '1';
    process.env.CONTAS_CONFERIDAS = '1';
  });
  afterEach(() => jest.restoreAllMocks());

  const guiasDe = (t: string): Promise<any[]> =>
    q(`select g.id::text as id, o.tipo || '.' || o.competencia || '.' || o.lugar as da, g.situacao, g.origem, g.valor_centavos::int as centavos, g.foto_ref from obrigacao_guia g join obrigacao o on o.id = g.obrigacao_id where g.tenant_id = $1 order by g.criado_em, g.id`, [t]);
  const conferidas = async (t: string): Promise<number> => (await q(`select count(*)::int as n from conta_pagar where tenant_id = $1`, [t]))[0].n;
  /** Nada ficou da foto: nem a guia, nem o arquivo, nem pedido, nem conta. */
  const nadaFicou = async (e: CasaDaAgenda): Promise<void> => expect([await guiasDe(e.t), guardados.length, await m.propostasDe(e.t), await m.titulos(e.t)]).toEqual([[], 0, [], []]);
  const textos = (d: readonly Dita[]): string[] => d.map((x) => x.texto);
  const confirmar = (e: CasaDaAgenda) =>
    q(`update obrigacao_ajuste set contador_id = $2, contador_whatsapp = '5511900000000', contador_confirmado_em = now() where tenant_id = $1`, [e.t, e.contador]);

  describe('a guia que chega', () => {
    it('confere com a agenda: diz a data e o valor da conferência e oferece lançar; de novo, pela conversa ou pela tela, é a mesma', async () => {
      const e = await m.casaDaAgenda();
      const { fez, ditas } = await m.manda(e, e.paulo);
      const [guia] = await guiasDe(e.t);
      const { versao } = ((await leitura.abrir(e.paulo, null, DAS)) as any).guia.guias[0];
      expect(fez).toBe('respondida');
      expect(guia).toEqual({ id: expect.any(String), da: DAS, situacao: 'aberta', origem: 'arquivo', centavos: 1_486_235, foto_ref: guardados[0].url });
      expect(ditas).toEqual([
        {
          para: e.tel.get(e.paulo.colaboradorId),
          texto: expect.stringMatching(/^Li a guia: DAS de novembro, R\$ 14\.862,35\. Vence segunda, 21\/12\. O dia 20 cai no domingo, .*\n\nBate com a agenda\. .*\n\nLanço nas contas a pagar\?$/),
          botoes: [{ id: `agd:lancar:${guia.id}:${versao}@${marcaDaEmpresa(e.t)}`, titulo: 'Lançar' }, { id: `agd:agoranao:${guia.id}@${marcaDaEmpresa(e.t)}`, titulo: 'Agora não' }],
        },
      ]);
      expect(ia.passos).toEqual(['geral', 'guia']);

      // A mesma guia não vira outra, e o arquivo repetido não fica guardado.
      expect((await m.manda(e, e.paulo)).ditas).toEqual(ditas);
      const pelaTela: any = await guias.registrar(e.pedro, null, { obrigacaoId: DAS, mes: '2026-11', documento: CNPJ, vencimento: '2026-12-21', linhaDigitavel: LIDA.linhaDigitavel });
      expect(pelaTela).toMatchObject({ jaEstava: true, guia: { id: guia.id } });
      expect((await guiasDe(e.t)).map((g) => [g.id, g.foto_ref])).toEqual([[guia.id, guia.foto_ref]]);
      expect(guardados.map((g) => g.url)).toEqual([guia.foto_ref]);
      // Nada foi lançado: a pessoa não respondeu.
      expect([await m.propostasDe(e.t), await m.titulos(e.t)]).toEqual([[], []]);
    });

    it('o FGTS antecipa e só se paga por Pix; o código fica na agenda', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      ia.guia = DO_FGTS;
      const { ditas } = await m.manda(e, e.paulo);
      expect(ditas[0].texto.split('\n\n')[0]).toBe('Li a guia: FGTS de novembro, R$ 4.932,80. Vence sexta, 18/12. O dia 20 cai no domingo, e a data vem antes. Ela só se paga por Pix, e o copia e cola está guardado.');
      expect((await guiasDe(e.t)).map((g) => g.da)).toEqual([FGTS]);
    });

    it('a de outro mês nunca vira conta: diz por quê e oferece perguntar ao contador, também com o botão de lançar na mão', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      ia.guia = DE_OUTUBRO;
      const { ditas } = await m.manda(e, e.paulo);
      expect(ditas[0].texto).toMatch(/^Li a guia que você mandou, de R\$ 13\.904,10\. /);
      expect(ditas[0].texto).toMatch(/outubro/);
      expect(ditas[0].texto).not.toMatch(/Lanço|Li a guia: DAS/);
      expect(titulos(ditas[0])).toEqual(['Pergunta ao contador', 'Ver na agenda']);
      const [{ id }] = await guiasDe(e.t);
      const { versao } = ((await leitura.abrir(e.paulo, null, DAS)) as any).guia.guias[0];
      const toque = await m.toca(e, e.paulo, `agd:lancar:${id}:${versao}`);
      expect(textos(toque.ditas)).toEqual([ditas[0].texto]);
      expect([await m.propostasDe(e.t), await m.titulos(e.t)]).toEqual([[], []]);
    });

    it('o que não é uma guia para pagar: o recibo, o exame e a guia sem valor não ficam em lugar nenhum', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const casos: [object, string][] = [
        [{ ...LIDA, especie: 'recibo' }, T.recibo], [{ ...LIDA, especie: 'saude' }, FRASES_DO_PAPEL_DE_SAUDE.conversa], [{ ...LIDA, valor: '', linhaDigitavel: '' }, T.semValor], [{ ...LIDA, tipo: 'parcelamento' }, T.semParcelamento],
      ];
      for (const [lida, frase] of casos) {
        ia.guia = lida;
        const { fez, ditas } = await m.manda(e, e.paulo);
        expect([fez, textos(ditas)]).toEqual(['respondida', [frase]]);
      }
      // A leitura caiu: o motivo, e o caminho da mão.
      ia.espera = async () => {
        if (ia.passos[ia.passos.length - 1] === 'guia') throw new Error('caiu');
      };
      const caiu = await m.manda(e, e.paulo);
      expect(textos(caiu.ditas)).toEqual([expect.stringMatching(/^Não consegui ler o arquivo agora\. Também dá para preencher à mão, em Financeiro › Impostos e obrigações/)]);
      await nadaFicou(e);
    });

    it('sem o armazenamento, nada fica na agenda, e a pessoa sabe', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      jest.spyOn(m.agenda.midia, 'uploadDocumento').mockRejectedValueOnce(new Error('fora do ar'));
      expect(textos((await m.manda(e, e.paulo)).ditas)).toEqual([T.naoGuardou]);
      await nadaFicou(e);
    });

    it('a que a agenda não reconhece segue para os documentos, sem outra leitura da agenda', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      ia.guia = { ...LIDA, especie: 'outro' };
      ia.documento = { tipo: 'conta', beneficiario: 'Receita Federal do Brasil', linhaDigitavel: LIDA.linhaDigitavel, valor: '14862,35', vencimento: '2026-12-21', legivel: true };
      await m.manda(e, e.paulo);
      expect(ia.passos.filter((p) => p === 'guia')).toHaveLength(1);
      expect(ia.passos).toContain('documento');
      expect(await guiasDe(e.t)).toEqual([]);
    });

    it('pelos documentos, que é o caminho de quem não tem o DMS Graph, a guia chega à agenda; o boleto do fornecedor, não', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      ia.documento = { tipo: 'conta', beneficiario: 'Receita Federal do Brasil', linhaDigitavel: LIDA.linhaDigitavel, valor: '14862,35', vencimento: '2026-12-21', legivel: true };
      const { fez, ditas } = await m.mandaPelosDocumentos(e, e.paulo);
      expect([fez, ia.passos]).toEqual([true, ['documento', 'guia']]);
      expect([ditas.length, titulos(ditas[0])]).toEqual([1, ['Lançar', 'Agora não']]);
      expect((await guiasDe(e.t)).map((g) => g.da)).toEqual([DAS]);
      ia.passos.length = 0;
      ia.documento = { tipo: 'boleto', beneficiario: 'Distribuidora de Teste', valor: '480,00', vencimento: '2026-12-28', legivel: true };
      await m.mandaPelosDocumentos(e, e.paulo);
      expect(ia.passos).toEqual(['documento']);
    });

    it('do gerente, a guia não é lida nem guardada, nem pela foto nem pelos documentos', async () => {
      const e = await m.casaDaAgenda();
      const { ditas } = await m.manda(e, e.gerson);
      expect(ditas).toEqual([{ para: e.tel.get(e.gerson.colaboradorId), texto: T.guiaDoGerente }]);
      expect(ia.passos).toEqual(['geral']);
      // Com as contas conferidas, os documentos leem a foto do gerente que tem "Financeiro" no perfil.
      m.documentos.registrarContas({ quemManda: async (p: object) => ({ ...p, nivel: 'gerente', loja: e.praia }) } as any);
      ia.documento = { tipo: 'conta', beneficiario: 'Receita Federal do Brasil', linhaDigitavel: LIDA.linhaDigitavel, valor: '14862,35', vencimento: '2026-12-21', legivel: true };
      expect(textos((await m.mandaPelosDocumentos(e, e.greta)).ditas)).toEqual([T.guiaDoGerente]);
      m.documentos.registrarContas(null as any);
      expect(ia.passos).toEqual(['geral', 'documento']);
      await nadaFicou(e);
    });

    it('com algo escrito junto, a pergunta vai à IA com a nota de que a guia já foi respondida; a legenda de uma encaminhada, não', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const { fez, ditas } = await m.manda(e, e.paulo, { legenda: 'essa é a certa?' });
      expect(titulos(ditas[0])).toEqual(['Lançar', 'Agora não']);
      expect(fez).toEqual({ pergunta: expect.stringContaining('A pessoa escreveu junto: essa é a certa?'), documento: false });
      expect((fez as any).pergunta).toContain('O Regem leu uma guia (DAS de novembro) e já respondeu');
      // Nem o valor, nem o CNPJ, nem o código entram na pergunta.
      expect((fez as any).pergunta).not.toMatch(/14\.862|12\.345\.678|\d{8,}/);
      expect((await m.manda(e, e.paulo, { legenda: 'paga isto hoje', encaminhada: true })).fez).toBe('respondida');
    });

    it('a leitura que demora diz que está andando, uma vez, antes da resposta', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      m.daAgenda.demoraMs = 5;
      ia.espera = () => new Promise((ok) => setTimeout(ok, 60));
      const { ditas } = await m.manda(e, e.paulo);
      expect(textos(ditas)).toEqual([T.lendo, expect.stringMatching(/^Li a guia: DAS de novembro/)]);
    });

    it('com o PIN por sessão ligado, nada é lido antes dele', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      await q(`insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)`, [e.t]);
      const { ditas } = await m.manda(e, e.paulo);
      expect(ditas[0].texto).toMatch(/^Para ler um documento com valores, confirme antes o seu PIN/);
      expect(ia.passos).toEqual(['geral']);
      expect([await guiasDe(e.t), guardados.length]).toEqual([[], 0]);
      // O caixa tem valores; abrir a agenda, não.
      expect((await m.toca(e, e.paulo, 'agd:caixa')).ditas[0].texto).toMatch(/PIN/);
      expect((await m.toca(e, e.paulo, `agd:ver:${DAS}`)).ditas[0].link?.url).toMatch(/\/financeiro\?obrigacao=das\.2026-11\.empresa$/);
    });

    it('pela conexão por QR Code não há botões: a frase manda à tela', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      m.conexao.qr = true;
      const [dita] = (await m.manda(e, e.paulo)).ditas;
      expect(dita.botoes).toBeUndefined();
      expect(dita.texto).toMatch(/Para lançar, abra Financeiro › Impostos e obrigações\. Lá ele pede o seu PIN de aprovação\.$/);
    });

    it('com a agenda desligada, a foto segue como sempre, com as mesmas instruções à IA; o botão velho diz que ela está desligada', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      delete process.env.AGENDA_OBRIGACOES;
      ia.documento = { tipo: 'conta', beneficiario: 'Receita Federal do Brasil', linhaDigitavel: LIDA.linhaDigitavel, valor: '14862,35', vencimento: '2026-12-21', legivel: true };
      await m.manda(e, e.paulo);
      expect(ia.passos).not.toContain('guia');
      expect(ia.pedidos[0].system).toBe(instrucoesDaFotoDoMister(true));
      expect(await guiasDe(e.t)).toEqual([]);
      expect(textos((await m.toca(e, e.paulo, `agd:pergunta:${DAS}`)).ditas)).toEqual([T.desligada]);
      expect(whatsapp.mandadas).toEqual([]);
    });
  });

  describe('lançar pede o PIN de aprovação', () => {
    /** A guia mandada e o toque em "Lançar": a mensagem com a página do PIN. */
    const pedeOPin = async (e: CasaDaAgenda, quem = e.paulo): Promise<Dita> => {
      const { ditas } = await m.manda(e, quem);
      const toque = await m.toca(e, quem, botao(ditas[0], 'Lançar'));
      expect(toque.fez).toBe(true);
      return toque.ditas[toque.ditas.length - 1];
    };

    it('a página mostra o que vai acontecer; só o PIN certo lança, uma vez, pela matriz, e a conta fica em aberto', async () => {
      const e = await m.casaDaAgenda();
      const pedido = await pedeOPin(e);
      expect(pedido.texto).toMatch(/^Vou fazer:\nLançar a guia em Contas a pagar: DAS de novembro\.\n• R\$ 14\.862,35\n• Vence segunda, 21\/12\n• É da empresa toda, e entra pela matriz: Loja Centro\n\nConfirme no Regem com o seu PIN de aprovação\./);
      expect(await m.pagina(pedido)).toMatchObject({
        titulo: 'Lançar a guia em Contas a pagar: DAS de novembro?', valor: 14_862.35, botao: 'Lançar', detalhe: 'Ela fica em aberto em Financeiro › Contas a pagar. Nada é pago.', pin: { tipo: 'aprovacao' },
      });
      expect((await m.propostasDe(e.t)).map((p) => [p.procedimento, p.nivel, p.situacao, p.loja])).toEqual([['lancar_guia', 'pin', 'proposta', null]]);

      expect(await m.digitaOPin(pedido, PIN_ERRADO)).toMatchObject({ situacao: 'recusado' });
      expect(await m.titulos(e.t)).toEqual([]);
      const feito = await m.digitaOPin(pedido, PIN);
      expect(feito).toEqual({ situacao: 'feita', texto: expect.stringMatching(/^✅ Feito às \d\d:\d\d\. A guia está em Contas a pagar: DAS de novembro, com o vencimento segunda, 21\/12\. Lançar não paga: quem paga é você, no banco\.$/) });
      expect(await m.titulos(e.t)).toEqual([expect.objectContaining({ status: 'aberto', valor: '14862.35', vencimento: '2026-12-21', unidade_id: e.centro })]);
      expect([await conferidas(e.t), (await m.caixa(e.t)).length]).toEqual([1, 0]);

      // De novo: nada é lançado outra vez, nem pela foto nem pelo botão velho.
      const outra = await m.manda(e, e.paulo);
      expect(outra.ditas).toEqual([{ para: e.tel.get(e.paulo.colaboradorId), texto: 'Li a guia: DAS de novembro, R$ 14.862,35. Ela já está em Financeiro › Contas a pagar. Nada foi lançado de novo.', botoes: [{ id: `agd:ver:${DAS}@${marcaDaEmpresa(e.t)}`, titulo: 'Ver na agenda' }] }]);
      const [{ id }] = await guiasDe(e.t);
      expect(textos((await m.toca(e, e.paulo, `agd:lancar:${id}:1`)).ditas)).toEqual([T.jaNasContas]);
      expect(textos((await m.toca(e, e.paulo, `agd:agoranao:${id}`)).ditas)).toEqual([T.jaNasContas]);
      expect(await m.titulos(e.t)).toHaveLength(1);
    });

    it('com a conferência das contas desligada, lança igual, pelo Financeiro de sempre', async () => {
      delete process.env.CONTAS_CONFERIDAS;
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const pedido = await pedeOPin(e);
      expect(await m.digitaOPin(pedido, PIN)).toMatchObject({ situacao: 'feita', texto: expect.stringContaining('A guia está em Contas a pagar: DAS de novembro') });
      expect(await m.titulos(e.t)).toEqual([expect.objectContaining({ status: 'aberto', valor: '14862.35', unidade_id: e.centro })]);
      expect(await conferidas(e.t)).toBe(0);
    });

    it('"Agora não" deixa a guia guardada; e pedir duas vezes vale o último link', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const { ditas } = await m.manda(e, e.paulo);
      expect(textos((await m.toca(e, e.paulo, botao(ditas[0], 'Agora não'))).ditas)).toEqual([T.agoraNao]);
      expect((await guiasDe(e.t))[0].situacao).toBe('aberta');
      const [primeiro] = (await m.toca(e, e.paulo, botao(ditas[0], 'Lançar'))).ditas;
      const [segundo] = (await m.toca(e, e.paulo, botao(ditas[0], 'Lançar'))).ditas;
      await expect(m.digitaOPin(primeiro, PIN)).rejects.toThrow('Este link não vale. Peça de novo ao Mister.');
      expect(await m.digitaOPin(segundo, PIN)).toMatchObject({ situacao: 'feita' });
      expect(await m.titulos(e.t)).toHaveLength(1);
    });

    it('a guia que mudou no meio: o botão velho mostra como ela está, e o PIN não lança', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const { ditas } = await m.manda(e, e.paulo);
      const [pedido] = (await m.toca(e, e.paulo, botao(ditas[0], 'Lançar'))).ditas;
      await q(`update obrigacao_guia set quem_recebe = 'Outro nome', updated_at = clock_timestamp() + interval '1 second' where tenant_id = $1`, [e.t]);
      const [velho] = (await m.toca(e, e.paulo, botao(ditas[0], 'Lançar'))).ditas;
      expect(velho.texto.startsWith(`${T.mudou}\n\nLi a guia: DAS de novembro`)).toBe(true);
      expect(await m.digitaOPin(pedido, PIN)).toEqual({ situacao: 'nao_deu', texto: expect.stringMatching(/^Não deu: /) });
      expect(await m.titulos(e.t)).toEqual([]);
      // Descartada na tela: o botão não acha mais.
      const [{ id }] = await guiasDe(e.t);
      await q(`update obrigacao_guia set situacao = 'descartada' where id = $1`, [id]);
      expect(textos((await m.toca(e, e.paulo, botao(velho, 'Lançar'))).ditas)).toEqual([T.sumiu]);
    });

    it('só quem pediu, com o acesso de agora, com o PIN criado e com a agenda ligada', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      await m.ligar(e, e.pia);
      const pedida = await m.manda(e, e.pia);
      expect(textos((await m.toca(e, e.pia, botao(pedida.ditas[0], 'Lançar'))).ditas)).toEqual([T.semPin]);
      expect(await m.propostasDe(e.t)).toEqual([]);

      const [guia] = ((await leitura.abrir(e.paulo, null, DAS)) as any).guia.guias;
      const executar = (autorizadaPor: string, mais: object = {}) =>
        m.daAgenda.executar({ id: 'p1', tenantId: e.t, nivel: 'pin', autorizadaPor, parametros: { colaboradorId: autorizadaPor, guiaId: guia.id, versao: guia.versao }, ...mais });
      const naoDeu = (texto: string) => ({ feita: false, texto });
      expect(await executar(e.pedro.colaboradorId, { parametros: { colaboradorId: e.paulo.colaboradorId, guiaId: guia.id, versao: guia.versao } })).toEqual(naoDeu(T.soDeQuemPediu));
      expect(await executar(e.gerson.colaboradorId)).toEqual(naoDeu(T.acessoMudou));
      expect(await executar(e.pia.colaboradorId)).toEqual(naoDeu(T.semPinAgora));
      expect(await executar(e.paulo.colaboradorId, { nivel: 'botao' })).toEqual(naoDeu(T.pedeOPin));
      delete process.env.AGENDA_OBRIGACOES;
      expect(await executar(e.paulo.colaboradorId)).toEqual(naoDeu(T.foiDesligada));
      expect(await m.titulos(e.t)).toEqual([]);
    });

    it('com o telefone em duas empresas, o botão vale para a empresa dele', async () => {
      const [a, b] = [await m.casaDaAgenda({ umaLojaSo: true }), await m.casaDaAgenda({ umaLojaSo: true })];
      const { ditas } = await m.manda(b, b.paulo);
      const em = [{ t: a.t, p: a.paulo }, { t: b.t, p: b.paulo }];
      expect((await m.toca(b, b.paulo, botao(ditas[0], 'Lançar'), { em })).fez).toBe(true);
      expect([(await m.propostasDe(a.t)).length, (await m.propostasDe(b.t)).length]).toEqual([0, 1]);
      // Sem a marca, não dá para saber de qual delas é: nada é feito.
      expect(await m.toca(b, b.paulo, `agd:cuido:${DAS}`, { em })).toEqual({ fez: false, ditas: [] });
    });
  });

  describe('a pergunta ao contador e o "Eu cuido"', () => {
    it('com o contato confirmado, um toque manda, uma vez, e o aviso sai da espera da pessoa', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      await confirmar(e);
      const [aviso] = (await m.volta(e, as('2026-12-15', '09:05'))).filter((d) => /DAS de novembro/.test(d.texto));
      const { ditas } = await m.toca(e, e.paulo, botao(aviso, 'Pergunta ao contador'));
      expect(textos(ditas)).toEqual([expect.stringMatching(/^Mandei para Contábil de Teste, pelo WhatsApp da loja:\n\n"Olá, Contábil de Teste! [^"]*DAS de novembro[^"]*"\n\nQuando a guia chegar, mande aqui a foto ou o PDF\.$/)]);
      expect(whatsapp.mandadas.map((x) => [x.tenantId, x.numero])).toEqual([[e.t, '5511900000000']]);
      expect(ditas[0].texto).toContain(whatsapp.mandadas[0].texto);
      expect(whatsapp.mandadas[0].texto).not.toMatch(/R\$|\d{2}\.\d{3}/);
      expect((await m.avisosDe(e.t)).find((a) => a.dados.obrigacaoId === DAS).dados.cientes).toEqual([e.paulo.colaboradorId]);
      expect(textos((await m.toca(e, e.paulo, botao(aviso, 'Pergunta ao contador'))).ditas)).toEqual(['Esta pergunta acabou de sair. Não mandei de novo.']);
      expect(whatsapp.mandadas).toHaveLength(1);
    });

    it('com o contato que ninguém confirmou, mostra antes para quem vai; trocado no meio, não vai a ninguém', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const [mostra] = (await m.toca(e, e.paulo, `agd:pergunta:${DAS}`)).ditas;
      expect(mostra.texto).toMatch(/^Vou mandar para Contábil de Teste, no \(11\) 90000-0000, pelo WhatsApp da loja:\n\n".*"\n\nNinguém confirmou este número ainda\. É ele mesmo\?$/s);
      expect([titulos(mostra), whatsapp.mandadas]).toEqual([['Pode mandar', 'Agora não'], []]);
      await q(`update contador set whatsapp = '11911111111' where id = $1`, [e.contador]);
      expect((await m.toca(e, e.paulo, botao(mostra, 'Pode mandar'))).ditas[0].texto).toMatch(/^Ninguém confirmou este contato ainda\./);
      expect(whatsapp.mandadas).toEqual([]);
      const [deNovo] = (await m.toca(e, e.paulo, `agd:pergunta:${DAS}`)).ditas;
      expect((await m.toca(e, e.paulo, botao(deNovo, 'Pode mandar'))).ditas[0].texto).toMatch(/^Mandei para Contábil de Teste/);
      expect(whatsapp.mandadas.map((x) => x.numero)).toEqual(['5511911111111']);
      expect(textos((await m.toca(e, e.paulo, botao(deNovo, 'Agora não'))).ditas)).toEqual([T.certo]);
    });

    it('o contato que mudou fora da agenda não recebe nada; com o envio desligado, a pessoa leva o texto pronto', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      await confirmar(e);
      await q(`update contador set whatsapp = '11911111111' where id = $1`, [e.contador]);
      expect((await m.toca(e, e.paulo, `agd:pergunta:${DAS}`)).ditas[0].texto).toMatch(/^O contato do contador mudou fora da agenda\. Confirme quem é, com o PIN, em Financeiro › Impostos e obrigações › Ajustes\./);
      await q(`update contador set whatsapp = '11900000000' where id = $1`, [e.contador]);
      await q(`update obrigacao_ajuste set mister_pergunta = false where tenant_id = $1`, [e.t]);
      const [pronta] = (await m.toca(e, e.paulo, `agd:pergunta:${DAS}`)).ditas;
      expect(pronta).toMatchObject({ texto: expect.stringMatching(/^A mensagem está pronta\. Abra o WhatsApp, confira e mande:/), link: { titulo: 'Abrir o WhatsApp', url: expect.stringContaining('wa.me/5511900000000') } });
      expect(whatsapp.mandadas).toEqual([]);
    });

    it('as perguntas da janela do IBS e da CBS: só para ler, com o botão de mandar', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const [dita] = (await m.toca(e, e.paulo, 'agd:perguntas:janela_ibs_cbs.2027.empresa')).ditas;
      expect(dita.texto).toMatch(/^É isto que eu mando ao contador:\n\n"[^"]*IBS[^"]*"$/);
      expect([titulos(dita), whatsapp.mandadas]).toEqual([['Mandar ao contador', 'Agora não'], []]);
    });

    it('"Eu cuido" fecha a pergunta e ela não volta; o aviso obrigatório continua aberto, só visto', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      const [semGuia] = (await m.volta(e, as('2026-12-15', '09:05'))).filter((d) => /DAS de novembro/.test(d.texto));
      expect(textos((await m.toca(e, e.paulo, botao(semGuia, 'Eu cuido'))).ditas)).toEqual(['Certo, fica com você. Quando a guia chegar, mande aqui a foto ou o PDF.']);
      const doDas = async () => (await m.avisosDe(e.t, true)).filter((a) => a.dados.obrigacaoId === DAS);
      expect((await doDas()).map((a) => [a.tipo, a.situacao, a.dados.resposta])).toEqual([['obrigacao_sem_guia', 'resolvido', 'cuido']]);
      expect((await m.volta(e, as('2026-12-16', '09:05'))).filter((d) => /DAS de novembro/.test(d.texto))).toEqual([]);
      expect((await doDas()).map((a) => a.situacao)).toEqual(['resolvido']);

      const [obrigatorio] = (await m.volta(e, as('2026-12-17', '09:05'))).filter((d) => /DAS de novembro/.test(d.texto));
      expect(textos((await m.toca(e, e.paulo, botao(obrigatorio, 'A guia está comigo'))).ditas)).toEqual(['Certo. Mande aqui a foto ou o PDF da guia, e eu confiro com a agenda.']);
      expect((await doDas()).map((a) => [a.tipo, a.situacao, a.dados.cientes ?? []])).toEqual([['obrigacao_sem_guia', 'resolvido', []], ['obrigacao_dia_seguro', 'aberto', [e.paulo.colaboradorId]]]);
    });

    it('nenhum botão da agenda vale para o gerente', async () => {
      const e = await m.casaDaAgenda();
      for (const id of [`agd:pergunta:${DAS}`, `agd:cuido:${DAS}`, `agd:ver:${DAS}`, 'agd:caixa', 'agd:decimo', 'agd:decimotodomes'])
        expect([id, textos((await m.toca(e, e.gerson, id)).ditas)]).toEqual([id, [T.semAcesso]]);
      expect(whatsapp.mandadas).toEqual([]);
    });
  });

  describe('o caixa, o 13º e os lembretes', () => {
    it('sem os dados, dizem o que falta; o lembrete do 13º é o mesmo ajuste da tela', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      expect((await m.toca(e, e.paulo, 'agd:caixa')).ditas[0].texto).toMatch(/^Ainda não dá para fazer a conta do caixa:\n• Falta o extrato do banco\./);
      expect((await m.toca(e, e.paulo, 'agd:decimo')).ditas[0].texto).toMatch(/^Ainda não dá para fazer a conta do 13º:\n• Falta a folha bruta da Centro\./);
      const { ajuste } = await m.agenda.base.vista(e.paulo, null);
      await contador.mudarAjustes(e.paulo, { versao: ajuste.versao, avisos: { decimo: false } } as any);
      expect(textos((await m.toca(e, e.paulo, 'agd:decimotodomes')).ditas)).toEqual([T.decimoLigado]);
      expect((await m.agenda.base.vista(e.paulo, null)).ajuste.avisos).toMatchObject({ decimo: true });
      expect(textos((await m.toca(e, e.paulo, 'agd:decimotodomes')).ditas)).toEqual([T.decimoLigado]);
    });

    it('"Me lembra em" marca o lembrete da pessoa, só com os lembretes do Mister ligados', async () => {
      const e = await m.casaDaAgenda({ umaLojaSo: true });
      expect(textos((await m.toca(e, e.paulo, 'agd:lembra:2027-01-04')).ditas)).toEqual([T.lembreteDesligado]);
      await q(`insert into mister_conversa_config (tenant_id, fica_de_olho) values ($1, true)`, [e.t]);
      const { ditas } = await m.toca(e, e.paulo, 'agd:lembra:2027-01-04');
      expect(textos(ditas)).toEqual([expect.stringMatching(/^Marquei o lembrete do caixa para .*04\/01/)]);
      expect(await q(`select colaborador_id::text as quem, tipo, rotulo, (quando at time zone 'America/Sao_Paulo')::text as quando from mister_vigia where tenant_id = $1`, [e.t])).toEqual([
        { quem: e.paulo.colaboradorId, tipo: 'lembrete', rotulo: T.lembreteDoCaixa, quando: '2027-01-04 09:00:00' },
      ]);
      expect(await m.toca(e, e.paulo, 'agd:lembra:amanha')).toEqual({ fez: false, ditas: [] });
      expect(await m.toca(e, e.paulo, 'agd:inventada')).toEqual({ fez: false, ditas: [] });
    });
  });
});
