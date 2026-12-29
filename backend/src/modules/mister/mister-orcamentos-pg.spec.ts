// "ENVIAR 9": O PEDIDO DE ORÇAMENTO NO MISTER, com o banco (fase M4; MT-6): da ferramenta que a IA chama à mensagem que sai, com as peças de verdade; de
// mentira, só o WhatsApp e o e-mail. O que a área escolhe e recusa está na `orcamento-pelo-mister-pg.spec.ts`; as palavras, na `mister-orcamentos.spec.ts`.
import { lerPelosNumeros } from '../compras-prontas/envio/envio.banco';
import { A_MANHA, type Manha, montarAManha } from '../manutencao-nuvem/mister/manha.teste-spec';
import { PIN } from '../manutencao-nuvem/manutencao-nuvem.teste-spec';
import { TEXTOS_DA_MANUTENCAO_NO_MISTER } from './mister-acoes-manutencao';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { MisterEntradaService } from './mister-entrada.service';
import { SESSAO_PEDE_PIN } from './mister-ferramentas.service';
import { abrirOMister, type Mensagem, type MisterDeTeste } from './mister-manutencao.teste-spec';
import { TEXTOS_DO_ORCAMENTO as T } from './mister-orcamentos';
import { TEXTOS_DO_LINK } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const comBanco = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-orcamentos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(240_000);

type P = Manha['ana'];

comBanco('"enviar 9": o pedido de orçamento no Mister (Postgres)', () => {
  let b: MisterDeTeste;
  let r: Manha;

  beforeAll(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    b = await abrirOMister(URL_PG!);
    r = await montarAManha(b.n);
    for (const p of [r.ana, r.marina, r.paulo]) await b.ligar(p);
    await b.n.prontaParaMandar(r.ana);
    for (const p of [r.marina, r.paulo]) await b.n.prontaParaMandar(p, { pin: false });
    for (const [nome, contato] of [['Esgoto Fácil', 'Bia'], ['Exaustão Rio', null], ['Forno Bom', 'Davi']] as const) await b.n.fornecedor(r.t, nome, { contato });
  });
  beforeEach(() => {
    process.env.COMPRAS_PRONTAS = '1';
    b.n.agora(A_MANHA);
    b.n.correio.noEmail = async () => b.n.correio.aceito();
    b.n.correio.saidas = [];
    Object.assign(b.conversa, { provedor: 'oficial', comAArea: true });
    b.ditas.length = 0;
    b.n.registros.length = 0;
    b.n.trilha.length = 0;
  });
  // O endereço de quem recebe e o telefone de quem pede não vão ao log, nem quando algo falha.
  afterEach(() => expect(JSON.stringify(b.n.registros)).not.toMatch(/exemplo\.test|loja\.test|5500011122/));
  afterAll(async () => {
    delete process.env.COMPRAS_PRONTAS;
    await b?.fechar();
  });

  const claro = (t: string): string => t.replace(/\u00a0/g, ' ');
  const textos = (ditas: readonly Mensagem[]): string[] => ditas.map((x) => claro(x.texto));
  const pede = (p: P, en: Record<string, unknown>): Promise<any> => b.chama(p, 'pedir_orcamento_da_manutencao', en);
  /** Pede, e a conversa manda o que ficou pronto. Volta com os números, o texto e a frase. */
  const mostra = async (p: P, en: Record<string, unknown>): Promise<{ numeros: number[]; texto: string; frase: string; dados: any }> => {
    const t = await pede(p, en);
    if (!t.mensagens?.length) throw new Error(`não mostrou: ${JSON.stringify(t.dados)}`);
    await b.manda(p, t.mensagens);
    b.ditas.length = 0;
    const texto = claro(t.mensagens[0].texto);
    return { numeros: t.dados.numeros, texto, frase: /\*(enviar [^*]+)\*\.$/.exec(texto)![1], dados: t.dados };
  };
  const digita = async (...a: Parameters<MisterDeTeste['digita']>): Promise<[boolean, ...string[]]> => {
    const { minha, ditas } = await b.digita(...a);
    return [minha, ...textos(ditas)];
  };
  const proposta = async (p: P): Promise<any> =>
    (await b.n.q(`select id::text as id, nivel, situacao, resultado, parametros from mister_proposta where parametros->>'colaboradorId' = $1 order by criada_em desc, id limit 1`, [p.u.colaboradorId]))[0];
  const trilha = (acao: string): any[] => b.n.trilha.filter((x: any) => x.acao === acao);
  const mudar = (nome: string, email: string): Promise<any[]> => b.n.q('update fornecedor set email = $3 where tenant_id = $1 and nome = $2', [r.t, nome, email]);
  /** Uma mensagem das compras, com o número seguinte da empresa. */
  const daCompra = async (): Promise<number> => {
    const [{ numero }] = await b.n.q('update compra_ajuste set ultimo_numero = ultimo_numero + 1 where tenant_id = $1 returning ultimo_numero as numero', [r.t]);
    await b.n.q(`insert into compra_rascunho (tenant_id, unidade_id, fornecedor_id, tipo, numero) select $1, $2, f.id, 'cotacao', $3 from fornecedor f where f.tenant_id = $1 order by f.nome limit 1`, [r.t, r.centro, numero]);
    return Number(numero);
  };

  it('a mensagem inteira aparece, e só a frase digitada manda: uma vez, com o texto que a pessoa viu', async () => {
    const { numeros: [numero], texto, frase, dados } = await mostra(r.marina, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'a coifa' });
    expect(dados).toEqual({ mostrada: true, numeros: [numero], para: ['Duto Limpo'], siga: expect.any(String) });
    expect(texto).toMatch(/^\*Pedido de orçamento \d+: Coifa e duto\*\n\nVai para Duto Limpo: Caio, por e-mail, em dutolimpo@exemplo\.test\.\n\nOlá\. Aqui é da /);
    expect(frase).toBe(`enviar ${numero}`);
    // O número é um só na empresa inteira: as compras acham o delas, e não este.
    const dasCompras = await daCompra();
    expect((await lerPelosNumeros(b.n.db, r.t, [r.centro], [numero, dasCompras])).map((x) => x.numero)).toEqual([dasCompras]);
    const p = await proposta(r.marina);
    expect(p).toMatchObject({ nivel: 'botao', situacao: 'proposta' });

    // Nem o botão, com o id montado à mão, nem o "1" mandam; e a frase é de quem pediu.
    expect(textos(await b.toca(r.marina, `prop:${p.id}:sim`))).toEqual([T.digite(frase)]);
    expect(textos(await b.toca(r.ana, `prop:${p.id}:sim`))).toEqual([TEXTOS_DAS_ACOES.naoDisponivel]);
    const peloNumero = (quem: P): Promise<string | null> => (MisterEntradaService.prototype as any).botaoPelaResposta.call({ db: b.n.db }, b.telefoneDe(quem), '1');
    expect(await peloNumero(r.marina)).toBeNull();
    expect(await digita(r.marina, 'pode mandar')).toEqual([false]);
    // Quem não pediu e digita a mesma frase não a viu: a mensagem segue o caminho de sempre.
    expect(await digita(r.ana, frase)).toEqual([false]);
    expect(b.n.correio.saidas).toEqual([]);

    const [minha, mandando, desfecho] = await digita(r.marina, frase);
    expect([minha, mandando]).toEqual([true, T.mandando]);
    expect(desfecho).toMatch(/^✅ Feito às \d\d:\d\d\. Mandado para Caio, por e-mail\. Os orçamentos ficam lado a lado em Tarefas › Manutenção, e quem escolhe é você\. A resposta vai para o seu e-mail/);
    expect(b.n.correio.saidas).toMatchObject([{ por: 'email', para: 'dutolimpo@exemplo.test' }]);
    const [, , , ...corpo] = texto.split('\n\n');
    expect(b.n.correio.saidas[0].texto).toContain(corpo[0]);
    expect(trilha('mister_proposta_autorizada')).toMatchObject([{ detalhe: { procedimento: 'mandar_orcamento_da_manutencao', pela: 'frase' }, origem: 'whatsapp' }]);
    expect(trilha('mandou_pedido_de_orcamento')).toHaveLength(1);

    // A mesma frase de novo não manda outra vez, e pedir de novo diz como está.
    expect(await digita(r.marina, `Enviar ${numero}.`)).toEqual([true, 'Esta mensagem já saiu, ou está saindo agora. Confira a situação dela.']);
    expect((await pede(r.marina, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'a coifa' })).dados.erro).toMatch(/já receberam o pedido ou já responderam/);
    expect(b.n.correio.saidas).toHaveLength(1);
  });

  it('para mais de uma, ou contato novo, a frase leva à página do PIN de aprovação, e só ela manda', async () => {
    const { numeros, frase, texto } = await mostra(r.ana, { qual: 'gordura', aQuem: ['Esgoto Fácil', 'Exaustão Rio'], loja: 'Loja Centro' });
    expect(numeros).toHaveLength(2);
    expect(texto).toMatch(/O PIN entra porque sai para mais de uma empresa, e uma é contato novo \(Exaustão Rio\)\./);
    const { minha, ditas: [link, ...mais] } = await b.digita(r.ana, frase);
    expect([minha, mais]).toEqual([true, []]);
    expect(link.texto).toMatch(/^Vou fazer:\nMandar os pedidos de orçamento \d+ e \d+: Caixa de gordura\.\n• Esgoto Fácil: Bia, por e-mail, em esgotofacil@exemplo\.test\n• Exaustão Rio, por e-mail/);
    expect(link.texto).toMatch(/\n\nO PIN entra porque [^\n]+\n\nConfirme no Regem com o seu PIN de aprovação\. O pedido vale até \d\d:\d\d\.$/);
    // Digitar de novo não gera outro link.
    expect(await digita(r.ana, frase)).toEqual([true, expect.stringMatching(/^Falta só o seu PIN: abra o botão que mandei logo acima\. Ele vale até \d\d:\d\d\.$/)]);

    const vista: any = await b.abreOLink(link);
    expect(vista).toMatchObject({ titulo: expect.stringMatching(/^Mandar os pedidos de orçamento \d+ e \d+: Caixa de gordura\?$/), botao: 'Mandar', valor: null, pin: { tipo: 'aprovacao' } });
    expect(vista.itens).toContain('Serviço: limpeza (caixa de gordura)');
    // O PIN do dia a dia não serve, e o errado não manda.
    expect((await b.digitaOPin(link, '1234')).volta).toMatchObject({ estado: vista.estado, erro: expect.any(String), restam: vista.restam });
    expect((await b.digitaOPin(link, '482914')).volta).toMatchObject({ estado: vista.estado, erro: TEXTOS_DO_LINK.pinErrado(4) });
    expect(b.n.correio.saidas).toEqual([]);

    const { ditas } = await b.digitaOPin(link, PIN);
    expect(textos(ditas)).toEqual([TEXTOS_DO_LINK.autorizada, expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Mandado para Bia, por e-mail; Exaustão Rio, por e-mail\./)]);
    expect(b.n.correio.saidas.map((s) => s.para).sort()).toEqual(['esgotofacil@exemplo.test', 'exaustaorio@exemplo.test']);
    // O link já usado não manda de novo.
    await b.digitaOPin(link, PIN);
    expect(b.n.correio.saidas).toHaveLength(2);
  });

  it('quem ainda não criou o PIN de aprovação ouve onde criar; e a frase continua valendo depois', async () => {
    const { frase } = await mostra(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', oQueOrcar: 'conserto do forno, que não acende', aQuem: ['Forno Bom'] });
    expect(await digita(r.marina, frase)).toEqual([true, T.semPin(frase)]);
    expect(await proposta(r.marina)).toMatchObject({ nivel: 'botao', situacao: 'proposta' });
    expect(b.n.correio.saidas).toEqual([]);
  });

  it('a fila de números é também das compras: só o que é da manutenção é meu, e os dois juntos não vão', async () => {
    const { numeros: [meu], frase } = await mostra(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'freezer da batata', oQueOrcar: 'conserto do freezer, que não liga', aQuem: ['Frio Total'], loja: 'Loja Centro' });
    const compra = await daCompra();
    // Só das compras: nada se diz, e a mensagem segue para elas.
    await b.manda(r.ana, [{ texto: `O rascunho ${compra} está pronto. Para mandar, digite *enviar ${compra}*.` }]);
    b.ditas.length = 0;
    expect(await digita(r.ana, `enviar ${compra}`)).toEqual([false]);
    // Os dois juntos: nenhum vai.
    expect(await digita(r.ana, `enviar ${compra} e ${meu}`)).toEqual([true, T.misturados]);
    expect(await proposta(r.ana)).toMatchObject({ situacao: 'proposta' });
    // O que não existe, e o da loja que a pessoa não vê.
    expect(await digita(r.ana, 'enviar 99999')).toEqual([false]);
    expect(await digita(r.ana, `enviar ${meu} e 99999`)).toEqual([false]);
    expect(await digita(r.paulo, frase)).toEqual([false]);
    // De dois orçamentos: cada um vai sozinho.
    const { numeros: [outro] } = await mostra(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', aQuem: ['Forno Bom'], loja: 'Loja Centro' });
    expect(await digita(r.ana, `enviar ${meu} e ${outro}`)).toEqual([true, T.deVarios]);
    expect(b.n.correio.saidas).toEqual([]);

    // Só meu: vai para o PIN, porque é contato novo.
    const { minha, ditas } = await b.digita(r.ana, frase);
    expect([minha, ditas[0].link?.url]).toEqual([true, expect.stringMatching(/^https:\/\/app\.exemplo\/m\//)]);
  });

  it('o último pedido desta frase foi da conferência fiscal, que também a usa: a mensagem não é minha', async () => {
    const { numeros: [n], frase } = await mostra(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', aQuem: ['Forno Bom'] });
    await b.manda(r.marina, [{ texto: `São ${n} produtos. Para corrigir os códigos, digite "enviar ${n}".` }]);
    b.ditas.length = 0;
    expect(await digita(r.marina, frase)).toEqual([false]);
    // Mostrada de novo, pelo número, volta a ser.
    expect((await mostra(r.marina, { numeros: [n] })).frase).toBe(frase);
    expect((await digita(r.marina, frase))[0]).toBe(true);
    // Na tela, a conversa é outra: vale o que ela mostrou lá.
    await b.n.q(`insert into mister_tela (tenant_id, colaborador_id, nivel, texto) values ($1, $2, 'gerente', $3)`, [r.t, r.marina.u.colaboradorId, `Corrija ${n} produtos: digite "enviar ${n}".`]);
    expect(await digita(r.marina, frase, { naTela: true })).toEqual([false]);
    await b.n.q('delete from mister_tela where tenant_id = $1', [r.t]);
  });

  it('mudou depois de mostrada: a pessoa vê como está agora e digita de novo; a que venceu, também', async () => {
    const { frase } = await mostra(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'coifa', aQuem: ['Duto Limpo'] });
    await mudar('Duto Limpo', 'novo.endereco@exemplo.test');
    const [minha, mudou, ...mais] = await digita(r.marina, frase);
    expect([minha, mais, b.n.correio.saidas]).toEqual([true, [], []]);
    expect(mudou).toMatch(new RegExp(`^${T.mudou}\\n\\n\\*Pedido de orçamento \\d+: Coifa e duto\\*\\n\\nVai para Duto Limpo: Caio, por e-mail, em novo\\.endereco@exemplo\\.test\\.`));

    await b.n.q(`update mister_proposta set vence_em = now() - interval '1 minute' where id = $1`, [(await proposta(r.marina)).id]);
    const [, confira] = await digita(r.marina, frase);
    expect(confira.startsWith(`${T.confira}\n\n*Pedido de orçamento`)).toBe(true);
    // O contato mudou desde a última mensagem que ela recebeu: por isso o PIN, que esta gerente ainda não criou.
    expect(await digita(r.marina, frase)).toEqual([true, T.semPin(frase)]);
    expect(b.n.correio.saidas).toEqual([]);
    await mudar('Duto Limpo', 'dutolimpo@exemplo.test');
  });

  it('venceu esperando o PIN: o Mister diz o que ficou sem ir', async () => {
    const { frase, numeros: [n] } = await mostra(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', aQuem: ['Forno Bom'], loja: 'Loja Centro' });
    const { ditas: [link] } = await b.digita(r.ana, frase);
    expect(link.link).toBeTruthy();
    b.ditas.length = 0;
    await b.n.q(`update mister_proposta set vence_em = now() - interval '1 minute' where id = $1`, [(await proposta(r.ana)).id]);
    await b.propostas.vencer();
    expect(textos(b.ditas)).toEqual([expect.stringContaining(`para mandar o pedido de orçamento ${n}`)]);
    expect(b.n.correio.saidas).toEqual([]);
  });

  it('o acesso vale o de agora: a decisão que passou a ser só do presidente, e o perfil que perdeu a manutenção', async () => {
    const { frase } = await mostra(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'coifa', aQuem: ['Duto Limpo'] });
    await b.n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, quemManda: 'presidente' });
    expect(await digita(r.marina, frase)).toEqual([true, 'O presidente deixou os pedidos de orçamento só com ele.']);
    expect((await pede(r.marina, { qual: 'gordura' })).dados.erro).toMatch(/^O presidente deixou os pedidos de orçamento só com ele\./);
    await b.n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, quemManda: 'gerente' });

    await b.comOPerfil(r.marina, { checklist: true });
    try {
      expect((await pede(r.marina, { qual: 'gordura' })).dados.erro).toBe(TEXTOS_DA_MANUTENCAO_NO_MISTER.semPermissao);
      expect(await digita(r.marina, frase)).toEqual([false]);
      // Autorizada antes, e executada depois de perder o acesso: não vai.
      const p = await proposta(r.marina);
      expect(await b.orcamentos.executar({ id: p.id, tenantId: r.t, parametros: p.parametros, autorizadaPor: r.marina.u.colaboradorId! })).toEqual({ feita: false, texto: T.mudouOAcesso });
      expect(await b.orcamentos.executar({ id: p.id, tenantId: r.t, parametros: p.parametros, autorizadaPor: r.ana.u.colaboradorId! })).toEqual({ feita: false, texto: T.soDeQuemPediu });
    } finally {
      await b.comOPerfil(r.marina, { checklist: true, manutencao: true });
    }
    expect(b.n.correio.saidas).toEqual([]);
  });

  it('com o PIN da sessão por digitar, nada aparece nem sai pelo WhatsApp; na tela, a pessoa já está no Regem', async () => {
    const { frase } = await mostra(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'coifa', aQuem: ['Duto Limpo'], loja: 'Loja Centro' });
    await b.n.q('insert into mister_conversa_config (tenant_id, pin_a_cada_h) values ($1, 12)', [r.t]);
    try {
      expect(await pede(r.ana, { qual: 'forno' })).toEqual({ ok: false, dados: { erro: SESSAO_PEDE_PIN } });
      const { minha, ditas } = await b.digita(r.ana, frase);
      expect([minha, ditas.length > 0, b.n.correio.saidas]).toEqual([true, true, []]);

      // Na tela, a resposta já é o que deu, sem o "mandando agora".
      expect(await digita(r.ana, frase, { naTela: true })).toEqual([true, expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Mandado para Caio, por e-mail\./)]);
      expect(b.n.correio.saidas).toHaveLength(1);
      expect(trilha('mister_proposta_autorizada')).toMatchObject([{ origem: 'tela' }]);
    } finally {
      await b.n.q('delete from mister_conversa_config where tenant_id = $1', [r.t]);
    }
  });

  it('a resposta do correio que se perdeu não é "feito", e nada sai de novo sozinho', async () => {
    const { frase } = await mostra(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'geladeira dos molhos', aQuem: ['Duto Limpo'], loja: 'Loja Centro' });
    b.n.correio.noEmail = async () => {
      throw new TypeError('fetch failed');
    };
    const [, , desfecho] = await digita(r.ana, frase);
    expect(desfecho).toMatch(/^Não deu: Para Caio, por e-mail: /);
    expect(await proposta(r.ana)).toMatchObject({ situacao: 'nao_deu' });
    expect(b.n.correio.saidas).toHaveLength(1);
    await digita(r.ana, frase);
    expect(b.n.correio.saidas).toHaveLength(1);
  });

  it('em "Para você", o cartão diz onde digitar e não traz botão', async () => {
    const { frase } = await mostra(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', aQuem: ['Forno Bom'] });
    const { tenantId, colaboradorId } = r.marina.u as any;
    const cartoes = await b.propostas.daPessoa({ tenantId, colaboradorId, nivel: 'gerente', lojas: [r.centro], dias: 7, limite: 50 });
    const p = await proposta(r.marina);
    const dele = cartoes.find((c) => c.id === p.id)!;
    expect(dele.botoes).toEqual([]);
    expect(claro(dele.titulo)).toMatch(new RegExp(`^Mandar o pedido de orçamento \\d+: Forno\\.\\nForno Bom: Davi, por e-mail[\\s\\S]*\\nPara mandar, digite "${frase}" na conversa\\.$`));
  });

  it('com o envio das compras desligado: o texto para copiar, e a frase não é minha; sem a área neste servidor, ele diz', async () => {
    const { frase } = await mostra(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', aQuem: ['Forno Bom'] });
    process.env.COMPRAS_PRONTAS = '0';
    const t = await pede(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'freezer da batata' });
    expect(t).toMatchObject({ ok: true, mensagens: [{ texto: expect.stringMatching(/^Olá\. Aqui é da /), memoria: expect.stringContaining('para a pessoa copiar') }], dados: { porQueNaoMando: expect.any(String) } });
    expect(await digita(r.marina, frase)).toEqual([false]);
    process.env.COMPRAS_PRONTAS = '1';
    b.conversa.comAArea = false;
    expect((await pede(r.marina, { qual: 'forno' })).dados.erro).toBe(TEXTOS_DA_MANUTENCAO_NO_MISTER.indisponivel);
    expect(await digita(r.marina, frase)).toEqual([false]);
    expect(b.n.correio.saidas).toEqual([]);
  });
});
