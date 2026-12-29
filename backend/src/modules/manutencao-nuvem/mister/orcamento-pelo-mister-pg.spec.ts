import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { MARCA_DO_ORCAMENTO } from '../orcamentos/orcamentos-envio.service';
import { abrirANuvem, type NuvemDeTeste, recusa, semDinheiro } from '../manutencao-nuvem.teste-spec';
import { A_MANHA, type Manha, montarAManha } from './manha.teste-spec';
import { lerPedidoDeOrcamento, mensagemDoOrcamento, type OrcamentoMostrado } from './orcamento-na-conversa';
import type { OrcamentoPreparado } from './orcamento-pelo-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_DO_TESTE = process.env.TEST_PG_URL;
const comBanco = URL_DO_TESTE ? describe : describe.skip;
jest.setTimeout(240_000);

// PEDIR ORÇAMENTO PELA CONVERSA, no banco de verdade, na manhã do desenho (28/01/2027): a conversa prepara pela porta da tela e nada sai daqui. O "enviar"
// digitado, o PIN e a proposta, que são do Mister, estão na `mister-orcamentos-pg.spec.ts`; as palavras, na `orcamento-na-conversa.spec.ts`.
comBanco('pedir orçamento pela conversa (Postgres)', () => {
  let n: NuvemDeTeste;
  let r: Manha;

  beforeAll(async () => {
    process.env.COMPRAS_PRONTAS = '1';
    n = await abrirANuvem(URL_DO_TESTE!);
    n.correio.noEmail = async () => n.correio.aceito();
    r = await montarAManha(n);
    await n.prontaParaMandar(r.ana);
    await n.prontaParaMandar(r.marina, { pin: false });
    n.correio.saidas = [];
  });
  beforeEach(() => {
    process.env.COMPRAS_PRONTAS = '1';
    n.agora(A_MANHA);
  });
  afterEach(() => expect(n.correio.saidas).toEqual([]));
  afterAll(async () => {
    delete process.env.COMPRAS_PRONTAS;
    await n?.fechar();
  });

  type Pessoa = { u: AuthUser };
  const prepara = (p: Pessoa, campos: Record<string, unknown>, loja: string | null = p.u.unidadeId ?? null): Promise<OrcamentoPreparado> =>
    n.orcamentoPeloMister.preparar(p.u, loja, lerPedidoDeOrcamento(campos));
  const mostrou = async (p: Pessoa, campos: Record<string, unknown>, loja?: string | null): Promise<OrcamentoMostrado & { nota: string | null }> => {
    const x = await prepara(p, campos, loja);
    if (x.que !== 'mostrar') throw new Error(`não mostrou: ${JSON.stringify(x)}`);
    return { ...x.mostrado, nota: x.nota };
  };
  const naoDeu = async (p: Pessoa, campos: Record<string, unknown>, loja?: string | null): Promise<string> => {
    const x = await prepara(p, campos, loja);
    return x.que === 'erro' ? String(x.dados.erro) : `não recusou: ${JSON.stringify(x)}`;
  };
  const quantos = async (): Promise<number[]> => {
    const [{ o, r: rascunhos }] = await n.q('select (select count(*)::int from manutencao_orcamento where tenant_id = $1) as o, (select count(*)::int from compra_rascunho where tenant_id = $1) as r', [r.t]);
    return [o, rascunhos];
  };
  const nomes = (o: OrcamentoMostrado): string[] => o.previa.mensagens.map((m) => m.fornecedor.nome);
  /** Uma mensagem das compras, com o número seguinte da empresa. */
  const daCompra = async (loja: string): Promise<number> => {
    const [{ numero }] = await n.q('update compra_ajuste set ultimo_numero = ultimo_numero + 1 where tenant_id = $1 returning ultimo_numero as numero', [r.t]);
    await n.q(`insert into compra_rascunho (tenant_id, unidade_id, fornecedor_id, tipo, numero) select $1, $2, f.id, 'cotacao', $3 from fornecedor f where f.tenant_id = $1 order by f.nome limit 1`, [r.t, loja, numero]);
    return Number(numero);
  };

  it('"a coifa" é a manutenção e o aparelho: sem dizer, pergunta; e o orçamento que está aberto é o que se mostra', async () => {
    expect(await naoDeu(r.ana, { qual: 'a coifa' })).toBe(
      'Há a manutenção da agenda (Coifa e duto: limpeza do duto, com laudo (Loja Centro)) e o aparelho (Coifa e duto (Loja Centro)). Se a pessoa não disse, pergunte se o orçamento é da manutenção ou de um conserto, e mande em tipoDoOrcamento.',
    );
    const antes = await quantos();
    const o = await mostrou(r.ana, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'a coifa', oQueOrcar: 'outra coisa', precisaAte: '2027-03-01' });
    // A Exaustec já respondeu: só falta a Duto Limpo. O que está aberto não muda porque alguém pediu de outro jeito.
    expect([o.orcamentoId, o.lojaId, o.nome, nomes(o), o.nota]).toEqual([r.doDuto, r.centro, 'Coifa e duto', ['Duto Limpo'], null]);
    expect(o.previa).toMatchObject({ pin: false, frase: `enviar ${o.previa.mensagens[0].numero}` });
    expect(o.previa.mensagens[0].texto).toContain('Serviço: limpeza do duto, com laudo\nPrecisamos até: quarta, 10/02');
    // O número nasce com a mensagem, e é dela para sempre.
    expect(await quantos()).toEqual([antes[0], antes[1] + 1]);
    const [{ numero }] = o.previa.mensagens;
    expect((await mostrou(r.marina, { numeros: [numero] })).previa.mensagens[0]).toMatchObject({ numero, versao: 1 });
    expect(await quantos()).toEqual([antes[0], antes[1] + 1]);
  });

  it('com nomes, entram no aberto com o mesmo pedido, achadas sem acento; o contato novo pede o PIN', async () => {
    await n.fornecedor(r.t, 'Exaustão Rio');
    const o = await mostrou(r.ana, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'coifa e duto', aQuem: ['a duto limpo', 'exaustao rio'] }, r.centro);
    expect([o.orcamentoId, nomes(o)]).toEqual([r.doDuto, ['Duto Limpo', 'Exaustão Rio']]);
    expect(o.nota).toMatch(/^Já há um orçamento aberto disto/);
    expect(o.previa).toMatchObject({ pin: true, avisosDoPin: ['O PIN entra porque sai para mais de uma empresa, e uma é contato novo (Exaustão Rio).'] });
    expect(mensagemDoOrcamento(o, 'Loja Centro').texto).toMatch(/^\*Pedidos de orçamento \d+ e \d+: Coifa e duto\*\nLoja Centro\n\n\d+\. Duto Limpo: Caio, por e-mail, em dutolimpo@exemplo\.test\.\n/);
    // Pedir de novo não repete a empresa.
    const denovo = await mostrou(r.ana, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'coifa', aQuem: ['Exaustão Rio'] }, r.centro);
    expect([denovo.previa.mensagens[0].numero, denovo.nota]).toEqual([o.previa.mensagens[1].numero, null]);
    expect(await naoDeu(r.ana, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'coifa', aQuem: ['Exaustec'] })).toMatch(/^A mensagem não vai agora a esta empresa\. Exaustec: respondeu\./);
    expect(await naoDeu(r.ana, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'coifa', aQuem: ['Zé das Coifas'] })).toMatch(/^Não achei "Zé das Coifas" em Cadastros › Fornecedores/);
  });

  it('sem orçamento aberto, ele nasce com quem já fez o serviço; quem a loja só conhece pelo nome não recebe', async () => {
    const antes = await quantos();
    expect(await naoDeu(r.marina, { qual: 'gordura', aQuem: ['Esgoto Fácil'] })).toMatch(/^Não achei "Esgoto Fácil" em Cadastros › Fornecedores/);
    expect(await quantos()).toEqual(antes);
    await n.fornecedor(r.t, 'Esgoto Fácil', { contato: 'Bia' });
    const o = await mostrou(r.marina, { qual: 'caixa de gordura', precisaAte: '2027-02-05' });
    // A Duto Limpo já fez um serviço aqui, mas não este.
    expect([o.nome, nomes(o)]).toEqual(['Caixa de gordura', ['Esgoto Fácil']]);
    expect(o.nota).toBe('Vai só a quem costuma fazer este serviço. Pergunte se a pessoa quer comparar com mais 2 empresas, com o nome delas.');
    expect(o.previa.mensagens[0].texto).toContain('Serviço: limpeza (caixa de gordura)\nPrecisamos até: sexta, 05/02');
    expect(await quantos()).toEqual([antes[0] + 1, antes[1] + 1]);
    const [linha] = await n.q('select criado_por, o_que, ate::text as ate from manutencao_orcamento where id = $1', [o.orcamentoId]);
    expect(linha).toEqual({ criado_por: r.marina.u.colaboradorId, o_que: 'limpeza (caixa de gordura)', ate: '2027-02-05' });
    // Cada rascunho leva a marca que diz de qual empresa do orçamento ele é.
    const marcas = await n.q('select dados from compra_rascunho where tenant_id = $1 and numero = any($2::int[])', [r.t, o.previa.mensagens.map((m) => m.numero)]);
    expect(marcas.every((m: any) => typeof m.dados[MARCA_DO_ORCAMENTO] === 'string')).toBe(true);
    // Pedido outra vez, é o mesmo.
    expect(await mostrou(r.ana, { qual: 'caixa de gordura' })).toMatchObject({ orcamentoId: o.orcamentoId, nota: null });
    expect(await quantos()).toEqual([antes[0] + 1, antes[1] + 1]);
  });

  it('o conserto de um aparelho: com o que a pessoa contou, e a quem ela disser', async () => {
    // Quem limpa o duto e a gordura não conserta o forno: sem nomes, a pergunta diz quem a loja conhece.
    expect(await naoDeu(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno' })).toBe(
      'Pergunte a quais empresas pedir, até 3, e chame de novo com os nomes: o pedido só vai a quem está em Cadastros › Fornecedores. Já fizeram outro serviço aqui: Esgoto Fácil e Duto Limpo.',
    );
    const o = await mostrou(r.ana, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'forno', oQueOrcar: 'conserto do forno, que não acende', aQuem: ['Frio Total'] }, r.centro);
    expect([o.nome, o.previa.mensagens[0].texto.includes('Serviço: conserto do forno, que não acende\nPrecisamos até: o quanto antes')]).toEqual(['Forno', true]);
    semDinheiro(mensagemDoOrcamento(o, null, null));
  });

  it('os números: o das compras, os misturados, os de dois orçamentos, o que não existe e o da loja que a pessoa não vê', async () => {
    const [duto] = (await mostrou(r.ana, { tipoDoOrcamento: 'manutencao_da_agenda', qual: 'coifa', aQuem: ['Duto Limpo'] }, r.centro)).previa.mensagens;
    const [gordura] = (await mostrou(r.ana, { qual: 'gordura' }, r.centro)).previa.mensagens;
    const compra = await daCompra(r.centro);
    const deQuem = async (p: Pessoa, numeros: number[]) => (await n.orcamentoPeloMister.deQuemSao(p.u, p.u.unidadeId ?? null, numeros)).que;
    expect(await deQuem(r.ana, [duto.numero])).toBe('deste');
    expect(await deQuem(r.marina, [duto.numero])).toBe('deste');
    expect(await deQuem(r.ana, [compra])).toBe('das_compras');
    expect(await deQuem(r.ana, [compra, duto.numero])).toBe('misturados');
    expect(await deQuem(r.ana, [duto.numero, gordura.numero])).toBe('de_varios');
    expect(await deQuem(r.ana, [duto.numero, 99_999])).toBe('nao_achei');
    // O gerente da outra loja não sabe nem que o número existe.
    expect(await deQuem(r.paulo, [duto.numero])).toBe('nao_achei');
    expect(await naoDeu(r.paulo, { numeros: [duto.numero] })).toBe(`Não achei o número ${duto.numero} entre as mensagens que esta pessoa vê.`);
    expect(await naoDeu(r.ana, { numeros: [compra] })).toMatch(/é de uma mensagem das compras/);
  });

  it('quem não pede orçamento ouve por quê: a equipe, e a gerente quando o presidente deixou só com ele', async () => {
    expect(await naoDeu(r.rafael, { qual: 'gordura' })).toBe('Quem pede e anota orçamento é o gerente da loja ou o presidente.');
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, quemManda: 'presidente' });
    expect(await naoDeu(r.marina, { qual: 'gordura' })).toBe('O presidente deixou os pedidos de orçamento só com ele. O orçamento que a loja receber pode ser anotado em Tarefas › Manutenção.');
    expect((await mostrou(r.ana, { qual: 'gordura' }, r.centro)).nome).toBe('Caixa de gordura');
    await n.mudarOsDaNuvem(r.ana, { lojaId: r.centro, quemManda: 'gerente' });
  });

  it('com o envio desligado: o texto inteiro para copiar, por que não mando, e nada guardado', async () => {
    process.env.COMPRAS_PRONTAS = '0';
    const antes = await quantos();
    const x = await prepara(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'freezer da batata', oQueOrcar: 'conserto do freezer, que não liga', precisaAte: '2027-02-02' });
    if (x.que !== 'copiar') throw new Error(`não copiou: ${JSON.stringify(x)}`);
    expect(x.texto.texto).toMatch(/^Olá\. Aqui é da .*Queremos um orçamento\.\n\nServiço: conserto do freezer, que não liga\nPrecisamos até: terça, 02\/02\n/);
    expect(x.texto.memoria).toBe('(mandei o texto do pedido de orçamento de Freezer da batata, para a pessoa copiar)');
    expect(x.dados).toMatchObject({ porQueNaoMando: 'O envio pelo Regem ainda não está ligado nesta empresa. Copie o texto e mande você.', depois: expect.stringMatching(/anota o preço e o dia em Tarefas › Manutenção/) });
    expect(JSON.stringify(x.dados)).not.toContain('Queremos um orçamento');
    expect(x.links).toEqual([{ rotulo: 'A ficha do aparelho', rota: `/manutencao?parte=aparelhos&abrir=${r.batata}` }]);
    expect(await quantos()).toEqual(antes);
    expect(await naoDeu(r.marina, { tipoDoOrcamento: 'conserto_de_aparelho', qual: 'freezer da batata', precisaAte: '2027-01-02' })).toMatch(/já passou/);
  });

  it('quem ainda não criou o PIN é sabido antes de pedir; e sem a proposta confirmada, nada vai', async () => {
    expect([await n.orcamentoPeloMister.semPin(r.ana.u), await n.orcamentoPeloMister.semPin(r.marina.u)]).toEqual([false, true]);
    expect(await recusa(n.orcamentoPeloMister.mandar({ ...r.ana.u, colaboradorId: undefined } as unknown as AuthUser, randomUUID()))).toMatchObject({ status: 409, code: 'NAO_CONFIRMADA' });
  });
});
