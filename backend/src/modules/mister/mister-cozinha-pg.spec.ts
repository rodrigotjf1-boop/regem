import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { perfilPadrao } from '../../auth/permissoes';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { SO_O_RELOGIO, URL_PG } from '../seguranca-alimentos/banco-dos-alimentos.teste-spec';
import { cenarioDoCaso, FONE } from '../seguranca-alimentos/caso-do-desenho.teste-spec';
import { gravarAEquipe, turnoDe, type CenarioDaCozinha } from '../seguranca-alimentos/equipe-da-cozinha.teste-spec';
import { linha } from '../seguranca-alimentos/lista-da-anvisa.teste-spec';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { conferenciaPedida, NA_AUDITORIA_DA_COZINHA, PRAZO_MUDADO, recusadaNaCozinha, TEXTOS_DA_COZINHA_NO_MISTER as T } from './mister-acoes-cozinha';
import { AGORA, BancoDaConversa, botao, HOJE, montarAConversa, textos, titulos, type Conversa, type Dita } from './mister-cozinha-banco.teste-spec';
import { recusaEscrita, recusaPronta } from './mister-cozinha-recusas';
import { SESSAO_PEDE_PIN } from './mister-ferramentas.service';
import { perguntaComFoto } from './mister-midia.regras';
import { TEXTOS_DA_PROPOSTA, TEXTOS_DA_SESSAO } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A COZINHA E A SEGURANÇA DOS ALIMENTOS NA CONVERSA COM O MISTER (fase S5), contra o Postgres de verdade: o que cada um pode ver, o que só se
// grava depois do toque, o segundo toque, o que mudou no meio e uma empresa contra a outra. As regras e as frases, uma a uma, estão nas specs
// sem banco (`mister-cozinha-*.spec.ts`, `mister-acoes-cozinha.spec.ts`). Tudo inventado.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-cozinha-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMBIENTE: Readonly<Record<string, string>> = { SEGURANCA_DOS_ALIMENTOS: '1', SAUDE_E_SEGURANCA: '1', MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-da-cozinha-na-conversa' };
const APAGADAS = ['EDGE_MODE', 'APP_URL', 'PRAZOS_DAS_PESSOAS', 'FISCALIZACAO'];
const PIN = '482913';

descrever('a cozinha na conversa com o Mister (Postgres)', () => {
  const banco = new BancoDaConversa();
  const antes: Record<string, string | undefined> = {};
  let c: Conversa;
  let quem: CenarioDaCozinha;
  /** Gil, da Loja Centro; Paula vê as duas lojas. */
  let gil: AuthUser;
  let paula: AuthUser;

  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), ...APAGADAS]) antes[k] = process.env[k];
    for (const k of APAGADAS) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    await banco.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await banco.desmontar();
  });
  beforeEach(async () => {
    jest.setSystemTime(AGORA);
    process.env.SEGURANCA_DOS_ALIMENTOS = '1';
    await banco.limpar();
    c = montarAConversa(banco);
    quem = await gravarAEquipe(banco);
    [gil, paula] = [quem.gerente, quem.presidente];
    for (const u of [gil, paula, quem.gerenteDoNorte]) await c.liga(u);
  });

  const feito = (l: readonly Dita[]): string => l.at(-1)?.texto ?? '';
  const contar = async (tabela: string): Promise<number> => (await banco.q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [banco.T]))[0].n;
  /** O perfil de acesso do gerente, com as áreas trocadas. A conversa relê do banco a cada passo. */
  const perfilDoGerente = async (areas: Record<string, unknown>): Promise<void> => {
    const [p] = await banco.q(`select id::text as id from perfil_acesso where tenant_id = $1 and nivel = 'gerente'`, [banco.T]);
    const permissoes = JSON.stringify({ ...perfilPadrao('gerente').permissoes, ...areas });
    if (p) return void (await banco.q(`update perfil_acesso set permissoes = $2 where id = $1`, [p.id, permissoes]));
    const id = await banco.novo('perfil_acesso', { tenant_id: banco.T, nome: 'Gerente', nivel: 'gerente', permissoes });
    await banco.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [gil.colaboradorId, id]);
  };
  /** As três da Loja Centro, medidas às 10h; a dos molhos saiu da faixa. */
  const aCozinhaDoCentro = async () => ({
    molhos: await c.equipamento('Geladeira dos molhos', 'frio', 5, { medidas: [['10:04', 8.4, true]] }),
    batata: await c.equipamento('Freezer da batata', 'gelo', -18),
    camara: await c.equipamento('Câmara fria', 'frio', 5, { medidas: [['10:06', 3.1]] }),
  });
  const pratos = async () => {
    const { pimenta } = await banco.estoqueDoDesenho();
    const comPimenta = async (nome: string) => {
      const ficha = await banco.novo('ficha_tecnica', { tenant_id: banco.T, nome });
      await banco.novo('ficha_ingrediente', { tenant_id: banco.T, ficha_id: ficha, insumo_nome: 'Pimenta', quantidade: 1, item_id: pimenta });
      return banco.produto(nome, { ficha });
    };
    return { pimenta, bacon: await comPimenta('X-bacon especial'), batata: await comPimenta('Batata com queijo'), suco: await banco.produto('Suco de laranja') };
  };
  const PIMENTA_RECOLHIDA = linha({ dia: '12/21/2026 00:00:00' });
  /** O cliente escreveu às 10:12 sobre o pedido 4821, das 20:14 da véspera. */
  const passouMal = async (p: { bacon: string; batata: string }): Promise<string> => {
    const cenario = cenarioDoCaso(banco);
    const pedido = await cenario.pedido({ em: '2026-12-21T23:14:00Z', itens: [[p.bacon, 'X-bacon especial', 1], [p.batata, 'Batata com queijo', 1]] });
    return cenario.caso({ em: '2026-12-22T13:12:00Z', pedidoId: pedido.id, cliente: 'Cliente Inventado' });
  };

  // ─── O que cada um ouve ──────────────────────────────────────────────────────

  describe('a consulta', () => {
    it('o gerente ouve a loja dele; a presidente, uma resposta de cada; a empresa ao lado, nada daqui', async () => {
      await aCozinhaDoCentro();
      await c.equipamento('Geladeira do norte', 'frio', 5, { loja: banco.norte });
      const daLoja = await c.consulta(gil, 'medidas');
      expect(daLoja).toMatchObject({ loja: 'Loja Centro', deMaisPerto: [{ equipamento: 'Geladeira dos molhos', oQueFoiFeito: 'ninguém contou ainda' }] });
      expect(daLoja.equipamentos.map((e: any) => [e.equipamento, e.situacao])).toEqual([['Geladeira dos molhos', 'Fora da faixa'], ['Freezer da batata', 'Faltou medir'], ['Câmara fria', 'Na faixa']]);
      expect(await c.consulta(gil, 'medidas', { loja: 'Loja Norte' })).toBe('Esta pessoa só consulta a loja Loja Centro.');

      const dasDuas = await c.consulta(paula, 'medidas');
      expect(dasDuas.lojas.map((l: any) => [l.loja, l.equipamentos.length])).toEqual([['Loja Centro', 3], ['Loja Norte', 1]]);
      expect(await c.consulta(paula, 'medidas', { loja: 'loja norte' })).toMatchObject({ loja: 'Loja Norte' });

      await banco.loja(banco.T2, 'Loja da vizinha');
      const vizinha = await banco.usuario(banco.T2, 'Vera Vizinha', 'presidente', null);
      await c.liga(vizinha);
      const dela = await c.consulta(vizinha, 'medidas');
      expect(dela.loja).toBe('Loja da vizinha');
      expect(JSON.stringify(dela)).not.toMatch(/molhos|batata|Centro|Norte/);
    });

    it('o perfil decide o assunto, relido a cada pergunta, e a sessão com PIN segura só o que traz pessoas', async () => {
      await aCozinhaDoCentro();
      await passouMal(await pratos());
      await perfilDoGerente({ checklist: false, pedidos: false });
      expect(await c.consulta(gil, 'medidas')).toBe('O perfil desta pessoa não abre Checklist & registros, onde ficam as medidas da cozinha.');
      expect(await c.consulta(gil, 'passou_mal')).toBe('O perfil desta pessoa não abre o Atendimento, onde fica o caso do cliente que passou mal.');
      expect(await c.consulta(gil, 'prato', { oQueProcura: 'x-bacon especial' })).toMatchObject({ prato: 'X-bacon especial' });
      await perfilDoGerente({});
      expect((await c.consulta(gil, 'passou_mal')).casos).toHaveLength(1);

      await banco.novo('mister_conversa_config', { tenant_id: banco.T, pin_a_cada_h: 12 });
      for (const assunto of ['regra_nova', 'passou_mal']) expect(await c.consulta(gil, assunto)).toBe(SESSAO_PEDE_PIN);
      expect(await c.consulta(gil, 'medidas')).toMatchObject({ loja: 'Loja Centro' });
    });

    it('o que o Mister não faz vai junto do dado, com a saída; a IA não ouve quem estava na cozinha, nem o nome e o telefone do cliente', async () => {
      await aCozinhaDoCentro();
      const recusado = await c.consulta(gil, 'medidas', {}, ['completa a planilha de ontem']);
      expect(recusado.oQueVoceNaoFaz).toEqual([{ porque: recusaPronta('completar').naoFaco, oQueDaParaFazer: recusaPronta('completar').oQueDaParaFazer }]);
      expect((await c.consulta(gil, 'medidas', {}, ['como tá a cozinha?'])).oQueVoceNaoFaz).toBeUndefined();

      await passouMal(await pratos());
      await turnoDe(banco, quem.gente.Ana, banco.centro, '2026-12-21');
      const r = await c.chama(gil, 'cozinha_e_alimentos', { assuntoDaCozinha: 'passou_mal', textoPronto: true }, ['o que eu respondo pro cliente?']);
      expect(r.dados.casos[0].quemEstavaNaCozinha).toBe('fica na tela, em Atendimento, no caso do cliente');
      expect(JSON.stringify(r.dados)).not.toMatch(new RegExp(`Ana|Cliente Inventado|Inventado|${FONE.slice(-8)}`));
      // O texto vai direto à pessoa; a memória da conversa, que a IA lê depois, guarda só que ele foi.
      expect(r.mensagens).toEqual([{ texto: expect.stringContaining('Quem fala é Gil, gerente da loja.'), chave: 'texto-do-caso', memoria: 'O texto pronto para responder ao cliente que passou mal.' }]);
    });

    it('desligada, a consulta e o pedido não existem; e a que falha diz que não deu para ler, sem estimar', async () => {
      await aCozinhaDoCentro();
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      expect(await c.consulta(gil, 'medidas')).toBe(T.indisponivel);
      expect(await c.pede(gil, 'anotar_medida', { equipamentoDaCozinha: 'câmara fria', grauMedido: '3,2' }, 'a câmara fria tá em 3,2')).toEqual({ para: '', texto: T.indisponivel });
      process.env.SEGURANCA_DOS_ALIMENTOS = '1';
      (c.cozinha as any).logger = { error: () => undefined };
      (c.alimentos.cozinha as any).db = banco.queFalha('cozinha_rotina');
      expect(await c.consulta(gil, 'medidas')).toBe(T.naoLi);
      expect(await c.pede(gil, 'anotar_medida', { equipamentoDaCozinha: 'câmara fria', grauMedido: '3,2' }, 'a câmara fria tá em 3,2')).toEqual({ para: '', texto: T.naoPreparei });
      expect(await c.pedidos()).toEqual([]);
    });
  });

  // ─── A medida ────────────────────────────────────────────────────────────────

  describe('a medida', () => {
    const FREEZER = { equipamentoDaCozinha: 'freezer da batata', grauMedido: '-18,4' };

    it('a que a pessoa disse só entra depois do toque, com a hora em que ela contou, e uma vez só', async () => {
      await aCozinhaDoCentro();
      const d = await c.pede(gil, 'anotar_medida', FREEZER, 'o freezer da batata tá em -18,4');
      expect(d.texto).toBe('Anotar −18,4 °C no freezer da batata, às 10:40.\n\nÉ isso? A pergunta vale por 10 minutos.');
      expect(titulos(d)).toEqual(['É isso', 'Corrigir']);
      expect(await c.medidas()).toEqual([]);

      jest.setSystemTime(new Date(AGORA.getTime() + 4 * 60_000));
      const [comecou, fim, ...mais] = await c.toca(gil, botao(d, 'É isso'));
      expect([comecou.texto, mais]).toEqual(['Anotando agora…', []]);
      expect(fim.texto).toMatch(/^✅ Feito às \d\d:\d\d\. Anotado: −18,4 °C no freezer da batata, às 10:40\. Está na faixa\.$/);
      expect(await c.medidas()).toEqual([{ equipamento: 'Freezer da batata', valor: -18.4, fora: false, origem: 'mister', por: gil.colaboradorId, em: AGORA.getTime() }]);

      expect(textos(await c.toca(gil, botao(d, 'É isso')))).toEqual([TEXTOS_DA_PROPOSTA.jaRespondida]);
      expect(await c.medidas()).toHaveLength(1);
      // Na tela é a mesma medida, e a planilha do mês a conta.
      expect((await c.consulta(gil, 'medidas')).equipamentos.find((e: any) => e.equipamento === 'Freezer da batata')).toMatchObject({ situacao: 'Na faixa', ultimaMedida: '−18,4 °C, Gil G., às 10:40' });
    });

    it('a da foto do visor vira a mesma pergunta; "Corrigir" não grava, e o número novo troca a pergunta', async () => {
      await aCozinhaDoCentro();
      const foto = perguntaComFoto({ resumo: 'o visor de um freezer', descricao: 'Visor digital. O número é -18,4 °C.', financeiro: false } as any, 'freezer da batata', 'ia');
      const d = await c.pede(gil, 'anotar_medida', FREEZER, foto);
      expect(d.texto).toMatch(/^Li −18,4 °C no freezer da batata, às 10:40\./);
      expect(textos(await c.toca(gil, botao(d, 'Corrigir')))).toEqual([recusadaNaCozinha('anotar_medida')]);
      expect(await c.medidas()).toEqual([]);

      const nova = await c.pede(gil, 'anotar_medida', { ...FREEZER, grauMedido: '-17,1' }, 'não, é -17,1', foto);
      expect(nova.texto).toBe('Anotar −17,1 °C no freezer da batata, às 10:40.\nFica fora da faixa: tem de ficar −18 °C ou menos.\n\nÉ isso? A pergunta vale por 10 minutos.');
      // As que esperam um toque vão à IA, para a resposta escrita também valer.
      expect(await c.cozinha.emAndamento(await c.escopo(gil))).toEqual([expect.stringContaining('−17,1 °C no freezer da batata')]);
      expect(await c.cozinha.emAndamento(await c.escopo(quem.gerenteDoNorte))).toEqual([]);
    });

    it('o que ninguém mediu não entra: o número sem origem, o encaminhado, o "tava certo" e a hora que passou', async () => {
      await aCozinhaDoCentro();
      const visor = { resumo: 'o visor de um freezer', descricao: 'Visor digital. O número é -18,4 °C.', financeiro: false } as any;
      const recusas: [string, string][] = [
        ['anota o freezer da batata', T.numeroSemOrigem('−18,4 °C')],
        [perguntaComFoto(visor, 'olha o freezer', 'ia', null, true), T.numeroDeOutraPessoa],
        ['ninguém mediu o freezer ontem, põe -18,4 que tava certo', recusaEscrita(recusaPronta('completar'))],
        ['anota -18,4 no freezer da batata às 7h', recusaEscrita(recusaPronta('hora'))],
      ];
      for (const [fala, motivo] of recusas) expect(await c.pede(gil, 'anotar_medida', FREEZER, fala)).toEqual({ para: '', texto: motivo });
      expect([await c.pedidos(), await c.medidas()]).toEqual([[], []]);
    });

    it('fora da faixa: a regra e os três botões; o destino é de quem mediu, e vale o primeiro toque', async () => {
      await aCozinhaDoCentro();
      const d = await c.pede(gil, 'anotar_medida', { equipamentoDaCozinha: 'câmara fria', grauMedido: '9' }, 'a câmara fria marcou 9 graus');
      const fim = (await c.toca(gil, botao(d, 'É isso'))).at(-1);
      expect(fim?.texto).toMatch(/^✅ Feito às \d\d:\d\d\. Anotado: 9 °C na câmara fria, às 10:40, fora da faixa\. .*Medir de novo às 11:10.*\nConfira: a porta fecha até o fim\? .*\n.*\n\nE a comida que estava dentro\? Isso é você quem decide, e eu guardo o que me disser\.$/);
      expect(titulos(fim)).toEqual(['Segue em uso', 'Separei', 'Descartei']);
      expect(await c.decisoes()).toEqual([]);

      // Nem a presidente responde por quem mediu, nem a gerente da outra loja.
      for (const outra of [paula, quem.gerenteDoNorte]) expect(textos(await c.toca(outra, botao(fim, 'Descartei')))).toEqual([TEXTOS_DAS_ACOES.naoDisponivel]);
      expect(await c.decisoes()).toEqual([]);

      const separei = await c.toca(gil, botao(fim, 'Separei'));
      expect(feito(separei)).toMatch(/^✅ Feito às \d\d:\d\d\. Anotado, da câmara fria\. A comida que estava dentro: separei\.$/);
      expect(textos(await c.toca(gil, botao(fim, 'Descartei')))).toEqual([TEXTOS_DA_PROPOSTA.jaRespondida]);
      expect(await c.decisoes()).toEqual([{ destino: 'separei', nota: null, por: gil.colaboradorId }]);
    });

    it('com a sessão esperando o PIN, o toque não muda nada: a resposta continua de pé até o PIN', async () => {
      await aCozinhaDoCentro();
      const d = await c.pede(gil, 'comida_da_medida', { equipamentoDaCozinha: 'geladeira dos molhos', oQueFoiFeito: 'a porta tava aberta, fechei' }, 'a porta tava aberta, fechei');
      expect(titulos(d)).toEqual(['Segue em uso', 'Separei', 'Descartei']);
      await banco.comPin(gil, PIN);
      await banco.novo('mister_conversa_config', { tenant_id: banco.T, pin_a_cada_h: 12 });
      expect(textos(await c.toca(gil, botao(d, 'Segue em uso')))[0]).toBe(TEXTOS_DA_SESSAO.botaoPedePin);
      const [p] = (await c.pedidos()).filter((x) => x.procedimento === 'comida_da_medida');
      expect([p.situacao, p.parametros.destino, await c.decisoes()]).toEqual(['proposta', null, []]);

      await banco.q(`update mister_vinculo set pin_ate = clock_timestamp() + interval '1 hour' where colaborador_id = $1`, [gil.colaboradorId]);
      expect(feito(await c.toca(gil, botao(d, 'Segue em uso')))).toContain('Anotado, da geladeira dos molhos: "a porta tava aberta, fechei". A comida que estava dentro: segue em uso.');
      expect(await c.decisoes()).toEqual([{ destino: 'segue', nota: 'a porta tava aberta, fechei', por: gil.colaboradorId }]);
    });

    it('o que a pessoa contou fica com a medida: nem a auditoria nem a proposta guardam a fala inteira', async () => {
      await aCozinhaDoCentro();
      const fala = 'a porta tava aberta, fechei. e a Fulana tá com dor de barriga hoje';
      const d = await c.pede(gil, 'comida_da_medida', { equipamentoDaCozinha: 'geladeira dos molhos', oQueFoiFeito: 'a porta tava aberta, fechei', destinoDaComida: 'separei' }, fala);
      // O destino que ela não disse não entra: os botões perguntam.
      expect(titulos(d)).toEqual(['Segue em uso', 'Separei', 'Descartei']);
      await c.toca(gil, botao(d, 'Separei'));
      const [p] = await c.pedidos();
      expect(JSON.stringify(p.parametros)).not.toMatch(/Fulana|barriga|pedidoDaPessoa/);
      const daProposta = await banco.q(`select acao, detalhe from audit_log where tenant_id = $1 and entidade_id = $2 order by seq`, [banco.T, p.id]);
      expect(daProposta.map((l) => l.acao)).toEqual(['mister_proposta_autorizada', 'mister_proposta_executada', 'mister_proposta_feita']);
      expect(daProposta[2].detalhe.resultado).toBe(NA_AUDITORIA_DA_COZINHA);
      expect(JSON.stringify(daProposta)).not.toMatch(/porta|Fulana|barriga/);
    });
  });

  // ─── A etiqueta, o lote, o prato e o curso ───────────────────────────────────

  describe('o prazo da etiqueta', () => {
    const arroz = () => banco.novo('ficha_tecnica', { tenant_id: banco.T, nome: 'Arroz cozido', validade_dias: 5, etiqueta: JSON.stringify({ tipo: 'pronta' }) });
    const dias = async (id: string) => (await banco.q(`select validade_dias from ficha_tecnica where id = $1`, [id]))[0].validade_dias;
    const muda = (u: AuthUser, ...falas: string[]) => c.pede(u, 'mudar_prazo_da_etiqueta', { etiquetaDoPrazo: 'arroz cozido', loja: u === paula ? 'Loja Norte' : '' }, ...falas);

    it('diminui até o limite da regra, só depois do toque; o que mudou no meio dá o motivo, e o que já está no limite não vira pergunta', async () => {
      const id = await arroz();
      const d = await muda(paula, 'muda o arroz');
      expect(d.texto).toBe(
        'Mudar a etiqueta de "Arroz cozido" de 5 dias para 3 dias.\nO máximo em São Paulo, a até 4 °C, a partir de 01/02/2027.\nVale para as próximas etiquetas. As que já estão coladas não mudam sozinhas. Muda em todas as lojas.\n\nMudo? A pergunta vale por 60 minutos.',
      );
      expect([titulos(d), await dias(id)]).toEqual([['Mudar para 3 dias', 'Agora não'], 5]);
      await banco.q(`update ficha_tecnica set validade_dias = 4 where id = $1`, [id]);
      expect(feito(await c.toca(paula, botao(d, 'Mudar para 3 dias')))).toMatch(/^Não deu: o prazo de "Arroz cozido" mudou enquanto você olhava: agora são 4 dias\./);
      expect(await dias(id)).toBe(4);

      const outra = await muda(paula, 'muda o arroz');
      expect(feito(await c.toca(paula, botao(outra, 'Mudar para 3 dias')))).toMatch(new RegExp(`^✅ Feito às \\d\\d:\\d\\d\\. ${PRAZO_MUDADO.slice(0, 40)}`));
      expect(await dias(id)).toBe(3);
      expect(await muda(paula, 'muda o arroz')).toEqual({ para: '', texto: T.etiquetaNoMaximo('Arroz cozido') });
    });

    it('"dá mais dois dias na etiqueta" não vira pedido nenhum, e quem só vê o Estoque não muda o prazo', async () => {
      await arroz();
      expect(await muda(paula, 'aumenta o prazo do arroz pra 7 dias')).toEqual({ para: '', texto: recusaEscrita(recusaPronta('validade')) });
      await perfilDoGerente({ estoque: { ver: true, criar: true, editar: false, excluir: false } });
      expect(await muda(gil, 'muda o arroz')).toEqual({ para: '', texto: T.semPermissaoDoPrazo });
      expect(await c.pedidos()).toEqual([]);
    });
  });

  describe('o lote do recolhido', () => {
    const pedir = (u: AuthUser, en: Record<string, unknown> = {}) => c.pede(u, 'pedir_conferencia_do_lote', { produtoRecolhido: 'pimenta', ...en }, 'pede pra alguém olhar a pimenta');
    const tarefas = () =>
      banco.q(
        `select d.titulo, d.prioridade, i.data::text as data, i.unidade_id::text as loja, i.colaborador_resolvido_id::text as quem from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id where i.tenant_id = $1`, [banco.T],
      );

    it('vira a tarefa de hoje de quem responde pela cozinha, uma só; quem conferiu no meio encerra o pedido', async () => {
      await pratos();
      expect(await pedir(gil)).toEqual({ para: '', texto: T.nadaRecolhido });
      await c.chegaALista(PIMENTA_RECOLHIDA);
      const d = await pedir(gil);
      expect(d.texto).toMatch(/^Pedir para Marina separar e conferir o lote: pimenta-do-reino moída Sabor da Serra\.\nSobram 3 potes\. Vira uma tarefa de hoje, na Loja Centro\.\nEnquanto o lote não for conferido/);
      expect([titulos(d), await tarefas()]).toEqual([['Pedir para Marina', 'Agora não'], []]);

      expect(feito(await c.toca(gil, botao(d, 'Pedir para Marina')))).toContain(conferenciaPedida('Marina'));
      expect(await tarefas()).toEqual([
        { titulo: 'Separar e conferir o lote: pimenta-do-reino moída Sabor da Serra', prioridade: 'alta', data: HOJE, loja: banco.centro.id, quem: quem.gente.Marina },
      ]);
      expect(await pedir(gil)).toEqual({ para: '', texto: T.loteJaPedido('Marina') });

      // O pedido que esperava o toque, e alguém conferiu antes na tela.
      await banco.q(`delete from tarefa_instancia where tenant_id = $1`, [banco.T]);
      const outro = await pedir(gil, { quemConfere: 'Téo' });
      const [r] = (await c.alimentos.recolhidos.lista(gil, banco.centro.id)).itens;
      const g = await c.alimentos.recolhidos.abrir(gil, banco.centro.id, r.id);
      await c.alimentos.recolhidos.conferir(gil, banco.centro.id, r.id, { resposta: 'outro', lote: 'CF-2211', versao: g.versao, pedido: randomUUID() } as any);
      expect(feito(await c.toca(gil, botao(outro, 'Pedir para Téo')))).toBe('Não deu: o lote de pimenta-do-reino moída Sabor da Serra não espera mais a conferência. Nada foi pedido.');
      expect(await tarefas()).toEqual([]);
    });

    it('quem não está na escala de hoje aparece na pergunta, e o Mister não escolhe a pessoa por conta própria', async () => {
      await pratos();
      await c.chegaALista(PIMENTA_RECOLHIDA);
      await turnoDe(banco, quem.gente.Téo, banco.centro, HOJE);
      expect((await pedir(gil)).texto).toContain('\nMarina não está na escala de hoje.\n');
      await banco.q(`update alimentos_config set responsavel_id = null where tenant_id = $1`, [banco.T]);
      expect((await pedir(gil)).texto).toMatch(/^Falta saber quem confere, porque ninguém foi escolhido como responsável pela cozinha\. Pergunte o nome e mande em quemConfere\. Na loja: .*Téo/);
      expect((await pedir(gil, { quemConfere: 'Diego' })).texto).toMatch(/^Não achei "Diego" na equipe desta loja\./);
    });
  });

  describe('tirar de venda', () => {
    const fora = () =>
      banco.q(
        `select p.nome as prato, u.nome as loja, v.origem from alimentos_fora_de_venda v join produto p on p.id = v.produto_id left join unidade u on u.id = v.unidade_id where v.tenant_id = $1 and v.voltou_em is null order by 1, 2`, [banco.T],
      );
    const travas = () => banco.q(`select count(*)::int as n from produto_pausa_estoque where tenant_id = $1 and pausado and motivo = $2`, [banco.T, MOTIVO_FORA_DE_VENDA]).then((r) => r[0].n);

    it('por causa do caso: só depois do toque, na loja do caso, com o mesmo registro da tela; voltar não sai por aqui', async () => {
      const p = await pratos();
      const tira = (prato: string) => c.pede(gil, 'tirar_de_venda', { pratoParaTirar: prato, porCausaDe: 'passou_mal' }, `tira o ${prato} de venda`);
      expect(await tira('x-bacon')).toEqual({ para: '', texto: T.semCasoAberto });
      await passouMal(p);
      const d = await tira('x-bacon');
      expect(d.texto).toMatch(/^Tirar "X-bacon especial" de venda na Loja Centro\.\nSai de: balcão e mesas; cardápio digital e robô do WhatsApp\.\n.*Para voltar a vender, só na tela, com o PIN: Cadastros › Cardápio\.\n\nTiro de venda\? A pergunta vale por 60 minutos\.$/s);
      expect([titulos(d), await travas()]).toEqual([['Tirar de venda', 'Agora não'], 0]);

      expect(feito(await c.toca(gil, botao(d, 'Tirar de venda')))).toMatch(/^✅ Feito às \d\d:\d\d\. "X-bacon especial": fora de venda.*\nPara voltar a vender, só na tela, com o PIN: Cadastros › Cardápio\.$/s);
      expect(await fora()).toEqual([{ prato: 'X-bacon especial', loja: 'Loja Centro', origem: 'caso' }]);
      expect(await travas()).toBe(1);
      expect((await banco.trilhaDaqui('tirou_de_venda'))[0]).toMatchObject({ de: p.bacon, loja: banco.centro.id });

      expect(textos(await c.toca(gil, botao(d, 'Tirar de venda')))).toEqual([TEXTOS_DA_PROPOSTA.jaRespondida]);
      expect(await tira('x-bacon')).toEqual({ para: '', texto: T.jaForaDeVenda('X-bacon especial') });
      expect(await travas()).toBe(1);
    });

    it('por causa do recolhido, e à mão: a presidente diz a loja, ou que é em todas', async () => {
      const p = await pratos();
      await c.chegaALista(PIMENTA_RECOLHIDA);
      const tira = (en: Record<string, unknown>) => c.pede(paula, 'tirar_de_venda', en, 'tira de venda');
      const pelaPimenta = await tira({ pratoParaTirar: 'batata', porCausaDe: 'recolhido', produtoRecolhido: 'pimenta', loja: 'Loja Centro' });
      expect(feito(await c.toca(paula, botao(pelaPimenta, 'Tirar de venda')))).toContain('"Batata com queijo": fora de venda');

      expect(await tira({ pratoParaTirar: 'suco' })).toEqual({ para: '', texto: T.digaOndeTirar(['Loja Centro', 'Loja Norte']) });
      const emTodas = await tira({ pratoParaTirar: 'suco', emTodasAsLojas: true });
      expect(emTodas.texto).toMatch(/^Tirar "Suco de laranja" de venda em todas as lojas\./);
      await c.toca(paula, botao(emTodas, 'Tirar de venda'));
      expect(await fora()).toEqual([
        { prato: 'Batata com queijo', loja: 'Loja Centro', origem: 'recolhido' },
        { prato: 'Suco de laranja', loja: 'Loja Centro', origem: 'a_mao' },
        { prato: 'Suco de laranja', loja: 'Loja Norte', origem: 'a_mao' },
      ]);
      expect(await contar('produto')).toBe(3);
      expect(p.bacon).toBeTruthy();
    });
  });

  it('o curso: vai para Tarefas de quem falta, com o endereço que o presidente guardou; mandado, não se repete sozinho', async () => {
    const manda = (en: Record<string, unknown> = {}) => c.pede(gil, 'mandar_curso', en, 'manda o curso pra quem falta');
    const mandados = () => banco.q(`select c.nome, m.onde, m.prazo::text as prazo from alimentos_mandado m join colaborador c on c.id = m.colaborador_id where m.tenant_id = $1 order by 1`, [banco.T]);
    expect(await manda()).toEqual({ para: '', texto: T.semEnderecoDoCurso });
    await banco.q(`update alimentos_config set curso_onde = 'https://curso.exemplo.com.br/alimentos' where unidade_id = $1`, [banco.centro.id]);
    const d = await manda();
    expect(titulos(d)).toEqual(['Pode mandar', 'Ainda não']);
    expect(await mandados()).toEqual([]);
    const fim = feito(await c.toca(gil, botao(d, 'Pode mandar')));
    expect(fim).toMatch(/^✅ Feito às/);
    const foram = await mandados();
    expect(foram.length).toBeGreaterThan(0);
    for (const m of foram) {
      expect(m).toMatchObject({ onde: 'https://curso.exemplo.com.br/alimentos', prazo: '2027-01-01' });
      expect([d.texto.includes(m.nome), fim.includes(m.nome)]).toEqual([true, true]);
    }
    expect((await manda()).texto).toMatch(/^O curso já foi mandado para quem falta/);
  });

  // ─── Quem pode, na hora do toque ─────────────────────────────────────────────

  describe('o que mudou entre a pergunta e o toque', () => {
    const medir = () => c.pede(gil, 'anotar_medida', { equipamentoDaCozinha: 'câmara fria', grauMedido: '3,2' }, 'a câmara fria tá em 3,2');

    it('o perfil, a loja e a peça desligada: o toque relê, diz o motivo e não grava', async () => {
      await aCozinhaDoCentro();
      const [peloPerfil] = [await medir()];
      await perfilDoGerente({ checklist: false });
      expect(feito(await c.toca(gil, botao(peloPerfil, 'É isso')))).toBe('Não deu: o seu perfil no Regem não permite mais anotar uma medida da cozinha. Nada foi feito.');
      await perfilDoGerente({});

      const pelaLoja = await medir();
      await banco.q(`update colaborador set unidade_id = $2 where id = $1`, [gil.colaboradorId, banco.norte.id]);
      expect(feito(await c.toca(gil, botao(pelaLoja, 'É isso')))).toBe('Não deu: esta ação era de uma loja que não é mais a sua. Nada foi feito.');
      await banco.q(`update colaborador set unidade_id = $2 where id = $1`, [gil.colaboradorId, banco.centro.id]);

      const comElaLigada = await medir();
      delete process.env.SEGURANCA_DOS_ALIMENTOS;
      expect(feito(await c.toca(gil, botao(comElaLigada, 'É isso')))).toBe('Não deu: a segurança dos alimentos não está ligada agora. Nada foi feito.');
      expect(await c.medidas()).toEqual([]);
    });

    it('o botão de uma empresa não vale na outra, nem o da colega: ninguém autoriza pela mão de outro', async () => {
      await aCozinhaDoCentro();
      const d = await medir();
      const vizinha = await banco.usuario(banco.T2, 'Vera Vizinha', 'presidente', null);
      await c.liga(vizinha);
      await expect(c.toca(vizinha, botao(d, 'É isso'))).rejects.toThrow('ninguém cuidou do botão');
      const comida = await c.pede(gil, 'comida_da_medida', { equipamentoDaCozinha: 'geladeira dos molhos', oQueFoiFeito: 'fechei a porta' }, 'fechei a porta');
      await expect(c.toca(vizinha, botao(comida, 'Separei'))).rejects.toThrow('ninguém cuidou do botão');
      expect(textos(await c.toca(paula, botao(d, 'É isso')))).toEqual([TEXTOS_DAS_ACOES.naoDisponivel]);
      expect([await c.medidas(), await c.decisoes()]).toEqual([[], []]);
    });

    it('Mister › Para você mostra a mesma pergunta com os mesmos botões, só a quem pediu', async () => {
      await aCozinhaDoCentro();
      const medida = await medir();
      const comida = await c.pede(gil, 'comida_da_medida', { equipamentoDaCozinha: 'geladeira dos molhos', oQueFoiFeito: 'fechei a porta' }, 'fechei a porta');
      const naTela = (u: AuthUser) => c.propostas.daPessoa({ tenantId: banco.T, colaboradorId: u.colaboradorId, nivel: u.categoria, lojas: [banco.centro.id, banco.norte.id], dias: 7, limite: 20 });
      const cartoes = await naTela(gil);
      expect(cartoes.map((x: any) => [x.procedimento, x.titulo.split('\n')[0]])).toEqual([
        ['comida_da_medida', 'Anotar, da geladeira dos molhos: "fechei a porta"?'], ['anotar_medida', 'Anotar 3,2 °C na câmara fria, às 10:40?'],
      ]);
      expect(cartoes.map((x: any) => x.botoes)).toEqual([comida.botoes, medida.botoes]);
      expect(await naTela(paula)).toEqual([]);
    });
  });
});
