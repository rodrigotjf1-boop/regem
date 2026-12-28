// O fiscal do restaurante pela conversa (FR4): quem pode o quê, o que a proposta guarda, o que cada toque faz e o que a recusa diz. Aqui a
// conferência é de mentira só no que vai ao banco: o produto, a lista e as mudanças saem das funções da tela. O caminho inteiro, com o
// banco, está em `mister-fiscal-pg.teste-spec.ts` (roda com o Mister, em `ia-empresa-pg.spec.ts`).
import { ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { faltaParaOMarco } from '../fiscal-conferencia/fiscal-conferencia.prontidao';
import {
  acharProdutos, confirmadosParaCorrigir, filtrarLista, linhaDaLista, mudancasDaCorrecao, mudancasDoProduto, produtoAberto, rotuloDaSituacao,
} from '../fiscal-conferencia/fiscal-conferencia.telas';
import { caso, daLojaDoPrototipo, HOJE, RIO, uuid, vendasDoPrototipo } from '../fiscal-conferencia/fiscal-conferencia.teste-spec';
import { TEXTOS_DO_FISCAL_NO_MISTER as T, type ParametrosFiscais } from './mister-acoes-fiscal';
import { botaoDoFiscal, ONDE_FICA_A_CONFERENCIA } from './mister-avisos-fiscal';
import type { EscopoDoMister } from './mister-ferramentas.service';
import { sobreABebida, sobreAConta, sobreANota, sobreOMarco, SO_O_PRESIDENTE_VE, type ListaLida, type LojasLidas } from './mister-fiscal-conversa';
import { MisterFiscalService, TEXTOS_DO_TOQUE_DO_FISCAL as TOQUE } from './mister-fiscal.service';

const EMPRESA = uuid(8001);
const LOJA = uuid(8002);
const PAULO = uuid(8003);
const PROPOSTA = uuid(8004);
const AVISO = uuid(8005);
const TELEFONE = '5521900000001';

const PRODUTOS = daLojaDoPrototipo();
const VENDAS = vendasDoPrototipo();
const produto = (chave: string) => PRODUTOS.find((p) => p.id === caso(chave).id)!;
const CONFIRMADOS = confirmadosParaCorrigir(PRODUTOS).map((p) => ({ id: p.id, versao: p.versao, nome: p.nome, mudancas: mudancasDoProduto(p) }));

const MARCO = {
  marco: faltaParaOMarco(HOJE),
  lojas: [
    {
      nome: 'Loja Centro', emiteRotulo: 'Emite NFC-e de verdade', produtosQueTravam: 5,
      itens: [
        { chave: 'ncm', titulo: 'NCM nos produtos', situacao: 'pronto', detalhe: 'Todos têm.' },
        { chave: 'rbt12', titulo: 'Receita dos 12 meses', situacao: 'conferir', detalhe: 'Informada em 11/2026: R$ 1.440.000,00.' },
        { chave: 'nota_teste', titulo: 'Nota de teste', situacao: 'falta', detalhe: 'Nenhuma ainda.' },
      ],
    },
  ],
} as unknown as LojasLidas;
const BEBIDA = {
  aplica: true as const, jaVale: false, texto: 'Perdem o desconto.', conta: 'Conta pela alíquota informada.', nota: { texto: 'A água não tinha.' },
  periodo: { texto: 'de 01 a 22/12' }, perdem: { vendaCentavos: 1_234_567, impostoCentavos: 45_678 }, semAliquota: ['Loja Sul'],
  itens: Array.from({ length: 14 }, (_, i) => ({ nome: `Bebida ${i}`, rotulo: 'Perde o desconto', vendaCentavos: 987_654, impostoCentavos: 34_321 })),
};
const CONTA = {
  situacao: 'pronta' as const, janela: { titulo: 'A janela', texto: 'De 01 a 31/03.' }, periodo: 'por mês, na média', naoSabe: ['A comissão do iFood.'],
  dentro: { totalCentavos: 1_293_949 },
  fora: { nenhuma: { totalCentavos: 2_071_119 }, metade: { totalCentavos: 1_856_530 }, todas: { totalCentavos: 1_641_941, titulo: 'Por fora custa mais' } },
};

const recusa = (message: string, code: string, details?: unknown) => new ConflictException({ message, code, ...(details ? { details } : {}) });

type Cena = {
  nivel?: 'presidente' | 'gerente';
  escopo?: Partial<EscopoDoMister>;
  /** O módulo da conferência não está nesta API (o servidor da loja). */
  semModulo?: boolean;
  semPin?: boolean;
  /** O WhatsApp do Mister ligado por QR Code: sem botões. */
  qr?: boolean;
  aviso?: Record<string, unknown> | null;
  /** O presidente recebe o aviso: o gerente pode pedir. */
  podePedir?: boolean;
};

function montar(cena: Cena = {}) {
  const nivel = cena.nivel ?? 'presidente';
  const e = {
    tenantId: EMPRESA, colaboradorId: PAULO, empresa: 'Empresa de Teste', nome: 'Paulo', nivel, lojas: [{ id: LOJA, nome: 'Loja Centro' }], lojaUnica: true,
    presa: nivel === 'gerente' ? LOJA : null, semLoja: false, permissoes: nivel === 'gerente' ? { fiscal: true } : null, verValores: nivel === 'presidente',
    ...cena.escopo,
  } as EscopoDoMister;
  const conferencia = {
    telas: {
      procurar: jest.fn(async (_u: any, _unidade: any, dito: string) =>
        acharProdutos(PRODUTOS, dito).map((p) => ({ id: p.id, nome: p.nome, codigo: p.codigo, aVenda: p.aVenda, situacao: p.situacao, rotulo: rotuloDaSituacao(p.situacao) }))),
      produto: jest.fn(async (u: any, _unidade: any, id: string) => {
        const p = PRODUTOS.find((x) => x.id === id)!;
        const presidente = u.categoria === 'presidente';
        const aberto = produtoAberto(p, [], { id: PAULO, presidente, lojas: 1, podePedir: cena.podePedir ?? true }, [RIO], HOJE);
        return presidente ? { ...aberto, venda: { centavos: VENDAS.get(p.id)!, texto: 'de 01 a 22/12' } } : aberto;
      }),
      ncm: jest.fn(async () => ({ itens: Array.from({ length: 12 }, (_, i) => ({ escrito: `2106.90.${10 + i}`, descricao: null, exemplo: null, quantos: 0 })) })),
      lista: jest.fn(async (u: any) => lista(u.categoria === 'presidente')),
      lojas: jest.fn(async () => MARCO),
      bebidas: jest.fn(async () => BEBIDA),
    },
    conta: { ler: jest.fn(async () => CONTA) },
    correcao: {
      mostrarUm: jest.fn(async (_u: any, id: string, para: any) => {
        const p = PRODUTOS.find((x) => x.id === id)!;
        return { id, nome: p.nome, versao: p.versao, de: p.codigos, para, mudancas: mudancasDaCorrecao({ de: p.codigos, para }), andamento: p.andamento };
      }),
      mostrarOsConfirmados: jest.fn(async () => CONFIRMADOS),
      corrigirPelaProposta: jest.fn(async (): Promise<any> => ({ ok: true, repetido: false, mensagem: '', corrigidos: [{ ...CONFIRMADOS[0], aindaNaoConfere: false }] })),
    },
    envio: {
      preparar: jest.fn(async (_u: any, pedido: any): Promise<any> => ({
        assunto: pedido.assunto, contador: { nome: 'Rita Contadora', chamado: 'Rita', final: '0123' }, texto: 'Olá, Rita. Segue a lista de 22/12.',
        unidade: pedido.unidade ?? null, itens: [], listaId: pedido.listaId ?? null, vaiJunto: 'a planilha com 5 produtos',
      })),
      mandarPelaProposta: jest.fn(async (): Promise<any> => ({ ok: true, repetido: false, mensagem: 'Mandei para Rita.' })),
    },
    pedido: {
      deQuem: jest.fn(async (): Promise<any> => null),
      pedir: jest.fn(async (): Promise<any> => ({ ok: true, avisado: true, mensagem: 'Pedido feito.' })),
    },
  };

  const enviadas: any[] = [];
  const propostas = {
    gravarDaConversa: jest.fn(async (..._a: any[]): Promise<any> => ({ id: PROPOSTA, venceEm: '2026-12-22T15:15:00Z' })),
    enviarLink: jest.fn(async (..._a: any[]): Promise<string | null> => 'https://app.invalid/m/x'),
  };
  const preferencia = { calar: jest.fn(async (..._a: any[]) => undefined), anotar: jest.fn(async (..._a: any[]) => undefined) };
  const dialeto = new PgDialect();
  const aviso = cena.aviso === undefined ? null : cena.aviso && { id: AVISO, tenantId: EMPRESA, tipo: 'fiscal_trava', situacao: 'aberto', ...cena.aviso };
  const db = {
    execute: async (consulta: SQL) => {
      const { sql: escrito, params } = dialeto.sqlToQuery(consulta);
      const rows = escrito.includes('from mister_aprovacao') ? (cena.semPin ? [] : [{ pinHash: 'x', frase: 'v1:teste' }])
        : escrito.includes('from mister_aviso') ? (aviso && params.includes(EMPRESA) ? [aviso] : [])
        : escrito.includes('from produto') ? (params.includes(EMPRESA) ? [{ id: params[0], tenantId: EMPRESA }] : [])
        : [{ em: `${params[0]}` }];
      return { rows };
    },
  };
  const s = new MisterFiscalService(
    db as any,
    { registrarConferenciaFiscal: () => undefined, escopoDaTela: async () => e } as any,
    propostas as any,
    { ler: async () => ({ provedor: cena.qr ? 'evolution' : 'oficial' }), enviar: async (telefone: string, m: any) => void enviadas.push({ telefone, ...m }) } as any,
    undefined,
    preferencia as any,
    { get: () => { if (cena.semModulo) throw new Error('Nest could not find FiscalConferenciaMisterService'); return conferencia; } } as any,
  );
  const quem = { telefone: TELEFONE, wamid: 'wamid.1', vinculos: [{ tenantId: EMPRESA, colaboradorId: PAULO, unidadeId: null, nivel, empresa: 'Empresa de Teste' }] } as any;
  return {
    s, e, conferencia, propostas, preferencia, enviadas, quem,
    perguntar: (en: Record<string, unknown>, loja: string | null = null) => s.consulta(e, en, { atual: loja, nome: 'Loja Centro' }),
    preparar: (c: ParametrosFiscais, falas: string[] = [], loja: string | null = null) => s.preparar(e, c, { atual: loja, nome: 'Loja Centro' }, { resultados: [], falas }),
    tocar: (botao: string, alvo = AVISO) => s.tocou(`fisc:${botao}:${alvo}`, quem),
    ultima: () => enviadas.at(-1),
  };
}

function lista(presidente: boolean): ListaLida {
  const vendas = presidente ? VENDAS : null;
  const { situacoes, itens } = filtrarLista(PRODUTOS, { situacao: 'todos', campo: null, busca: '' }, vendas);
  return {
    produtosAVenda: 148, foraDeVenda: { total: 0, travam: 0 }, situacoes, itens: itens.map(({ p, mudancas }) => linhaDaLista(p, mudancas, vendas)),
    corrigirJunto: presidente ? { total: CONFIRMADOS.length, itens: CONFIRMADOS } : null,
    contador: presidente ? { nome: 'Rita Contadora', temWhatsapp: true, onde: null, esperando: 3, ultimaLista: { dia: '2026-12-18', quantos: 9 } } : null,
  };
}

const daAba = (r: { dados: any }) => r.dados as Record<string, any>;
/** Todo número com cara de dinheiro da loja de teste: a venda, o imposto e os totais. */
const DINHEIRO = /R\$|12345[.,]?67|456[.,]78|9876[.,]?54|343[.,]21|12939|20711|18565|16419|1234567|45678/;

const chaveDeAntes = process.env.FISCAL_CONFERENCIA;
const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];
beforeEach(() => {
  process.env.FISCAL_CONFERENCIA = '1';
  // O dia é o do protótipo: a data escrita sai sem o ano só enquanto ele é o de agora (ERR-2070).
  jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: new Date(`${HOJE}T15:00:00Z`) });
  // A frase do PIN desta loja de teste não abre: a leitura avisa no log e segue.
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});
afterAll(() => {
  if (chaveDeAntes === undefined) delete process.env.FISCAL_CONFERENCIA;
  else process.env.FISCAL_CONFERENCIA = chaveDeAntes;
});

describe('desligada, ou sem o módulo da conferência', () => {
  const tudoRecusa = async (cena: Cena) => {
    const m = montar({ ...cena, aviso: { dados: { assunto: 'trava', produtoId: caso('puro').id, pronto: true } } });
    expect(await m.perguntar({})).toEqual({ ok: false, dados: { erro: T.indisponivel } });
    expect(await m.preparar({ acao: 'corrigir_fiscal', produtoFiscal: 'puro', codigos: {} })).toEqual({ erro: T.indisponivel });
    expect(await m.s.executar({ id: PROPOSTA, procedimento: 'corrigir_fiscal', parametros: {} }, m.e)).toEqual({
      feita: false, texto: 'a conferência fiscal não está ligada agora. Nada foi feito.',
    });
    expect(await m.s.ofertaAoGerente({ ...m.e, nivel: 'gerente', permissoes: { fiscal: true } }, { produtoFiscal: 'puro' }, { atual: null, nome: '' })).toBeNull();
    expect(await m.tocar('corrigir')).toBe(true);
    expect(await m.tocar('pedir', caso('puro').id)).toBe(true);
    expect(m.enviadas.map((x) => x.texto)).toEqual([T.indisponivel, T.indisponivel]);
    expect(m.propostas.gravarDaConversa).not.toHaveBeenCalled();
  };

  it('sem a chave, tudo recusa', async () => {
    delete process.env.FISCAL_CONFERENCIA;
    await tudoRecusa({});
  });
  it('com a chave e sem o módulo, também', () => tudoRecusa({ semModulo: true }));
});

describe('a consulta', () => {
  it('o presidente recebe os valores, o "enviar N" e o que falta para março', async () => {
    const r = daAba(await montar().perguntar({ assuntoFiscal: 'resumo' }));
    expect(r.quantos).toEqual({ aNotaNaoSai: 4, naoCombinam: 4, oContadorConfirmou: 6, comOContador: 3, ficaramComoEstao: 1, corrigidos: 2 });
    expect(r.aNotaNaoSaiCom[0]).toEqual({ nome: 'Cerveja puro malte 600 ml', oQueFalta: 'CFOP de 5102 para 5405', vendeuNoMes: 2940 });
    expect(r.paraCorrigirOsConfirmados).toBe('enviar 6');
    expect(r.contador).toMatchObject({ nome: 'Rita', produtosEsperandoResposta: 3, ultimaLista: 'sexta, 18/12, com 9' });
    expect(r.para01DeMarco.lojas[0].falta.map((x: any) => x.item)).toEqual(['Receita dos 12 meses', 'Nota de teste']);
  });

  it('o gerente recebe o motivo, sem valor, sem o contador e sem o "enviar N"; pergunta pela loja dele', async () => {
    const m = montar({ nivel: 'gerente' });
    const r = await m.perguntar({});
    expect(JSON.stringify(r)).not.toMatch(/vendeuNoMes|enviar \d|Rita|R\$/);
    expect(daAba(r).orientacao).toContain('Quem corrige é o presidente');
    expect(m.conferencia.telas.lista.mock.calls[0].slice(1)).toEqual([LOJA, {}]);
    expect((m.conferencia.telas.lista.mock.calls[0] as any[])[0]).toMatchObject({ categoria: 'gerente', unidadeId: LOJA, origem: 'mister' });
  });

  it('sem a permissão Fiscal, o gerente não lê nada; a bebida e a conta são só do presidente', async () => {
    const sem = montar({ nivel: 'gerente', escopo: { permissoes: {} } });
    for (const assuntoFiscal of ['resumo', 'produto', 'marco', 'bebida', 'conta'])
      expect(await sem.perguntar({ assuntoFiscal, produtoFiscal: 'smash' })).toMatchObject({ ok: false, dados: { erro: expect.stringContaining('permissão Fiscal') } });
    expect(sem.conferencia.telas.lista).not.toHaveBeenCalled();
    expect(sem.conferencia.telas.procurar).not.toHaveBeenCalled();

    const com = montar({ nivel: 'gerente' });
    for (const assuntoFiscal of ['bebida', 'conta']) expect(await com.perguntar({ assuntoFiscal })).toEqual({ ok: false, dados: { erro: SO_O_PRESIDENTE_VE } });
    expect(com.conferencia.telas.bebidas).not.toHaveBeenCalled();
    expect(com.conferencia.conta.ler).not.toHaveBeenCalled();
  });

  it('com o PIN da sessão pendente, nenhum valor sai: nem na bebida, nem na conta, nem na venda do produto', async () => {
    const m = montar({ escopo: { verValores: false, pinPendente: true } });
    for (const assuntoFiscal of ['resumo', 'marco', 'bebida', 'conta']) expect(JSON.stringify(await m.perguntar({ assuntoFiscal }))).not.toMatch(DINHEIRO);
    expect(JSON.stringify(await m.perguntar({ produtoFiscal: 'smash' }))).not.toContain('vendeuNoMes');
    // Com o PIN, os mesmos assuntos trazem os números: a conferência acima procura o que existe.
    const comPin = montar();
    for (const assuntoFiscal of ['marco', 'bebida', 'conta']) expect(JSON.stringify(await comPin.perguntar({ assuntoFiscal }))).toMatch(DINHEIRO);
  });

  it('um produto: o motivo e os códigos que a casa já usa; com o nome dito, "minha nota está certa?" é sobre ele', async () => {
    const m = montar();
    const r = daAba(await m.perguntar({ assuntoFiscal: 'resumo', produtoFiscal: ' smash  DUPLO ' }));
    expect(r.produto).toMatchObject({ nome: 'Smash duplo da casa', aNotaSai: false, vendeuNoMes: 1148 });
    expect(r.sugestoes).toHaveLength(8);
    expect(m.conferencia.telas.ncm.mock.calls[0]).toEqual([expect.objectContaining({ tenantId: EMPRESA }), { produtoId: caso('smash').id }]);
    // A cerveja já tem o código proposto: nada a escolher, nada a buscar.
    m.conferencia.telas.ncm.mockClear();
    expect(daAba(await m.perguntar({ produtoFiscal: 'puro malte' })).sugestoes).toBeUndefined();
    expect(m.conferencia.telas.ncm).not.toHaveBeenCalled();
  });

  it('dois produtos com o mesmo nome, nenhum, e o nome em branco', async () => {
    const m = montar();
    const dois = daAba(await m.perguntar({ produtoFiscal: 'refrigerante' }));
    expect(dois.achei.map((x: any) => x.nome)).toEqual(['Refrigerante 2 litros', 'Refrigerante lata 350 ml']);
    expect(dois.observacao).toContain('Pergunte à pessoa qual é');
    expect(m.conferencia.telas.produto).not.toHaveBeenCalled();
    expect(daAba(await m.perguntar({ produtoFiscal: 'lasanha' }))).toMatchObject({ produto: null, observacao: T.naoAchado('lasanha') });
    expect(await m.perguntar({ assuntoFiscal: 'produto', produtoFiscal: '' })).toEqual({ ok: false, dados: { erro: T.digaOProduto } });
  });

  it('ao gerente, a oferta de pedir; pela conexão por QR Code, o caminho da tela; sem presidente que receba, nem uma nem outra', async () => {
    const pergunta = { assuntoFiscal: 'produto', produtoFiscal: 'smash' };
    const id = caso('smash').id;
    const r = await montar({ nivel: 'gerente' }).perguntar(pergunta);
    expect(r.mensagens).toEqual([
      {
        texto: 'Quer que eu peça ao presidente para corrigir Smash duplo da casa? Ele recebe o pedido com o que falta.',
        botoes: [{ id: `fisc:pedir:${id}`, titulo: 'Pedir ao presidente' }, { id: `fisc:deixa:${id}`, titulo: 'Deixa' }],
        chave: `oferta-fiscal:${id}`,
      },
    ]);
    expect(daAba(r)).toMatchObject({ quemCorrige: 'o presidente', aVenda: expect.stringContaining('normal') });
    expect(daAba(r).comoPedir).toBeUndefined();

    const qr = await montar({ nivel: 'gerente', qr: true }).perguntar(pergunta);
    expect(qr.mensagens).toBeUndefined();
    expect(daAba(qr).comoPedir).toBe(`Em ${ONDE_FICA_A_CONFERENCIA}, abra o produto e toque em "Pedir ao presidente".`);

    const ninguem = await montar({ nivel: 'gerente', podePedir: false }).perguntar(pergunta);
    expect(ninguem.mensagens).toBeUndefined();
    expect(daAba(ninguem).comoPedir).toBeUndefined();
    expect((await montar().perguntar(pergunta)).mensagens).toBeUndefined();
  });

  it('a recusa da tela vira resposta, com o motivo; o erro de verdade sobe', async () => {
    const m = montar({ nivel: 'gerente' });
    m.conferencia.telas.lista.mockRejectedValueOnce(new ForbiddenException({ message: 'O seu usuário está sem loja no cadastro.', code: 'SEM_LOJA' }));
    expect(await m.perguntar({})).toEqual({ ok: false, dados: { erro: 'O seu usuário está sem loja no cadastro.' } });
    m.conferencia.telas.lista.mockRejectedValueOnce(new Error('conexão perdida'));
    await expect(m.perguntar({})).rejects.toThrow('conexão perdida');
  });
});

describe('o que a proposta guarda', () => {
  const corrigir = (produtoFiscal: string, codigos = {}): ParametrosFiscais => ({ acao: 'corrigir_fiscal', produtoFiscal, codigos });

  it('corrigir um: só ele, com a versão, o de → para e o que a mensagem mostrou', async () => {
    const m = montar();
    const r: any = await m.preparar(corrigir('puro malte'));
    const p = produto('puro');
    expect(r).toEqual({
      unidadeId: null, alvo: `produto:${p.id}`,
      parametros: {
        acao: 'corrigir_fiscal', produtoId: p.id, nome: p.nome, versao: p.versao, de: p.codigos, para: { cfop: '5405' }, linhas: ['CFOP: de 5102 para 5405'],
      },
      resumo: expect.stringMatching(/^Vou mudar só Cerveja puro malte 600 ml: CFOP de 5102 para 5405\. .* Vale para as próximas notas\. As já emitidas não mudam\.$/),
    });
  });

  it('quem pediu a correção vai junto, para receber o desfecho', async () => {
    const m = montar();
    m.conferencia.pedido.deQuem.mockResolvedValue({ por: uuid(8010), porNome: 'Gerson' });
    const r: any = await m.preparar(corrigir('puro malte'));
    expect(r.parametros).toMatchObject({ pedidaPor: uuid(8010), pedidaPorNome: 'Gerson', resumoDoPedido: r.resumo.slice(0, 400) });
  });

  it('o gerente não prepara nada; sem o PIN de aprovação, só a mensagem ao contador', async () => {
    const gerente = montar({ nivel: 'gerente' });
    const todas: ParametrosFiscais[] = [
      corrigir('puro malte'), { acao: 'corrigir_confirmados', quantos: 6 }, { acao: 'mandar_ao_contador', assunto: 'lista', produtoFiscal: null, texto: null },
    ];
    for (const c of todas) expect(await gerente.preparar(c, ['enviar 6'])).toEqual({ erro: T.soPresidente });

    const semPin = montar({ semPin: true });
    expect(await semPin.preparar(todas[0])).toEqual({ erro: T.crieOPin });
    expect(await semPin.preparar(todas[1], ['enviar 6'])).toEqual({ erro: T.crieOPin });
    expect(await semPin.preparar(todas[2])).toHaveProperty('parametros');
  });

  it('nome que não existe ou repetido, código sem origem e código igual ao de hoje: a recusa diz o que fazer', async () => {
    const m = montar();
    expect(await m.preparar(corrigir('lasanha'))).toEqual({ erro: T.naoAchado('lasanha') });
    expect(await m.preparar(corrigir('refrigerante'))).toEqual({ erro: expect.stringContaining('Achei mais de um produto') });
    expect(await m.preparar(corrigir('smash'))).toEqual({ erro: T.faltaOCodigo('Smash duplo da casa', 'o NCM') });
    expect(await m.preparar(corrigir('smash', { ncm: '21069090' }))).toEqual({ erro: T.codigoSemOrigem('2106.90.90') });
    expect(await m.preparar(corrigir('smash', { ncm: '21069090' }), ['usa o 2106.90.90'])).toHaveProperty('parametros');
    m.conferencia.correcao.mostrarUm.mockRejectedValueOnce(recusa('Os códigos são os mesmos de hoje.', 'NADA_MUDA'));
    expect(await m.preparar(corrigir('puro malte'))).toEqual({ erro: T.jaSaoEsses('Cerveja puro malte 600 ml') });
    m.conferencia.correcao.mostrarUm.mockRejectedValueOnce(recusa('Com estes códigos, a nota ainda não sai.', 'AINDA_TRAVA'));
    expect(await m.preparar(corrigir('puro malte'))).toEqual({ erro: 'Com estes códigos, a nota ainda não sai.' });
    m.conferencia.correcao.mostrarUm.mockRejectedValueOnce(new Error('conexão perdida'));
    await expect(m.preparar(corrigir('puro malte'))).rejects.toThrow('conexão perdida');
  });

  it('vários: a lista de agora, com a versão de cada um, e só com "enviar 6" nesta mensagem', async () => {
    const m = montar();
    const seis: ParametrosFiscais = { acao: 'corrigir_confirmados', quantos: 6 };
    const r: any = await m.preparar(seis, ['Enviar 6']);
    expect(r).toMatchObject({ alvo: 'confirmados', parametros: { acao: 'corrigir_confirmados', quantos: 6, itens: CONFIRMADOS.map(({ id, versao }) => ({ id, versao })) } });
    expect(r.parametros.linhas).toHaveLength(6);
    for (const [c, falas] of [[seis, ['sim']], [seis, ['ok', 'enviar 6']], [{ ...seis, quantos: 5 }, ['enviar 5']]] as [ParametrosFiscais, string[]][])
      expect(await m.preparar(c, falas)).toEqual({ erro: T.peloEnviar(6) });
    m.conferencia.correcao.mostrarOsConfirmados.mockResolvedValueOnce([]);
    expect(await m.preparar(seis, ['enviar 6'])).toEqual({ erro: T.semConfirmados });
  });

  it('ao contador: a mensagem pronta ou a da pessoa, e o produto dito vai pelo id', async () => {
    const m = montar();
    const mandar = (texto: string | null, produtoFiscal: string | null = null): ParametrosFiscais => ({ acao: 'mandar_ao_contador', assunto: 'lista', produtoFiscal, texto });
    const r: any = await m.preparar(mandar(null, 'caipirinha'), [], LOJA);
    expect(m.conferencia.envio.preparar.mock.calls[0][1]).toEqual({ assunto: 'lista', unidade: LOJA, ids: [caso('caipi').id], listaId: null });
    expect(r).toMatchObject({ alvo: 'contador:lista', parametros: { acao: 'mandar_ao_contador', texto: 'Olá, Rita. Segue a lista de 22/12.', contador: { final: '0123' } } });
    expect(r.resumo).toBe(
      'Pronto para mandar para Rita, no WhatsApp com final 0123:\n\n"Olá, Rita. Segue a lista de 22/12."\n\nVai junto a planilha com 5 produtos.\n\nMando? A pergunta vale por 24 horas.',
    );
    const outro = 'Rita, veja os 5 até dia 28, por favor.';
    expect(await m.preparar(mandar(outro), ['pede para ela ver os 5'])).toEqual({ erro: T.textoSemOrigem('28') });
    expect(await m.preparar(mandar(outro), ['pede para ela ver os 5 até dia 28'])).toMatchObject({ parametros: { texto: outro } });
    m.conferencia.envio.preparar.mockRejectedValueOnce(recusa('Não há contador cadastrado.', 'SEM_CONTADOR'));
    expect(await m.preparar(mandar(null))).toEqual({ erro: 'Não há contador cadastrado.' });
  });
});

describe('o desfecho', () => {
  const p = (procedimento: string, parametros: any = {}) => ({ id: PROPOSTA, procedimento, parametros });

  it('diz o que foi feito pelo que o serviço devolveu', async () => {
    const m = montar();
    expect(await m.s.executar(p('corrigir_fiscal'), m.e)).toEqual({ feita: true, texto: expect.stringContaining(CONFIRMADOS[0].nome) });
    expect(m.conferencia.correcao.corrigirPelaProposta).toHaveBeenCalledWith(expect.objectContaining({ colaboradorId: PAULO, origem: 'mister' }), PROPOSTA);
    expect(await m.s.executar(p('mandar_ao_contador'), m.e)).toEqual({ feita: true, texto: 'Mandei para Rita.' });
  });

  it('a recusa diz o motivo exato; a falha no meio manda conferir na tela', async () => {
    const m = montar();
    m.conferencia.correcao.corrigirPelaProposta.mockRejectedValueOnce(recusa('A lista mudou.', 'LISTA_MUDOU', { total: 4 }));
    expect(await m.s.executar(p('corrigir_confirmados', { quantos: 6 }), m.e)).toEqual({
      feita: false,
      texto: 'a lista mudou depois da mensagem: agora são 4 produtos confirmados. Nada foi corrigido. Para corrigir os de agora, responda enviar 4.',
    });
    m.conferencia.correcao.corrigirPelaProposta.mockRejectedValueOnce(new Error('conexão perdida'));
    expect(await m.s.executar(p('corrigir_fiscal'), m.e)).toEqual({
      feita: false, texto: `algo falhou no meio. Confira em ${ONDE_FICA_A_CONFERENCIA} antes de pedir de novo.`,
    });
  });
});

describe('os botões do aviso', () => {
  const daCerveja = { dados: { assunto: 'trava', produtoId: caso('puro').id, pronto: true, contador: 'Rita' } };

  it('o que não é daqui passa adiante: o id torto, o aviso de outra empresa e o de outro assunto', async () => {
    const m = montar({ aviso: null });
    expect(await m.s.tocou('fisc:corrigir:1', m.quem)).toBe(false);
    expect(await m.tocar('corrigir')).toBe(false);
    expect(await montar({ aviso: { tipo: 'impressora', dados: {} } }).tocar('ver')).toBe(false);
    expect(await m.s.tocou(`fisc:ver:${AVISO}`, { ...m.quem, vinculos: [] })).toBe(false);
    expect(m.enviadas).toEqual([]);
  });

  it('o gerente, o aviso resolvido e o botão que o aviso não tem mais: cada um com a sua frase, e nada é proposto', async () => {
    for (const [cena, frase] of [
      [{ nivel: 'gerente', aviso: daCerveja }, TOQUE.naoESeu],
      [{ aviso: { ...daCerveja, situacao: 'resolvido' } }, TOQUE.jaResolvido],
      [{ aviso: { dados: { assunto: 'trava' } } }, TOQUE.mudou],
    ] as [Cena, string][]) {
      const m = montar(cena);
      expect(await m.tocar('corrigir')).toBe(true);
      expect(m.enviadas).toEqual([{ telefone: TELEFONE, texto: frase }]);
      expect(m.propostas.gravarDaConversa).not.toHaveBeenCalled();
    }
  });

  it('"Corrigir": a proposta do produto, pelo PIN, e o link; sem o PIN de aprovação, diz onde criar', async () => {
    const m = montar({ aviso: daCerveja });
    await m.tocar('corrigir');
    const [tenant, , , acao, nivel, parametros, prazo] = m.propostas.gravarDaConversa.mock.calls[0];
    expect([tenant, acao, nivel, prazo]).toEqual([EMPRESA, 'corrigir_fiscal', 'pin', 15]);
    expect(parametros).toMatchObject({ produtoId: caso('puro').id, para: { cfop: '5405' }, colaboradorId: PAULO, nivel: 'presidente' });
    expect(m.propostas.enviarLink.mock.calls[0]).toEqual([PROPOSTA, PAULO, TELEFONE, expect.stringMatching(/^Vou mudar só Cerveja puro malte 600 ml.*autorize no Regem com o seu PIN\. O pedido vale até 12:15\.$/s)]);
    expect(m.enviadas).toEqual([]);

    m.propostas.enviarLink.mockResolvedValueOnce(null);
    await m.tocar('corrigir');
    expect(m.ultima().texto).toBe(TOQUE.semLink);
    m.propostas.gravarDaConversa.mockResolvedValueOnce(null);
    await m.tocar('corrigir');
    expect(m.ultima().texto).toBe(T.emAndamento);

    const semPin = montar({ aviso: daCerveja, semPin: true });
    await semPin.tocar('corrigir');
    expect(semPin.ultima().texto).toBe(T.crieOPin);
    expect(semPin.propostas.gravarDaConversa).not.toHaveBeenCalled();
  });

  it('"Mandar" e "Lembrar": a mensagem do assunto do aviso, com "Mandar" e "Mudar o texto"', async () => {
    const pediu = async (botao: string, dados: Record<string, unknown>) => {
      const m = montar({ aviso: { tipo: dados.assunto === 'combina' || dados.assunto === 'resposta' ? 'fiscal_contador' : 'fiscal_datas', dados: { contador: 'Rita', ...dados } } });
      await m.tocar(botao);
      expect(m.ultima().botoes).toEqual([{ id: `prop:${PROPOSTA}:sim`, titulo: 'Mandar' }, { id: `prop:${PROPOSTA}:nao`, titulo: 'Mudar o texto' }]);
      return m.conferencia.envio.preparar.mock.calls[0][1];
    };
    const itens = [{ id: caso('caipi').id, versao: 'v' }, { id: caso('vinho').id, versao: 'v' }];
    expect(await pediu('mandar', { assunto: 'combina', itens })).toEqual({ assunto: 'lista', unidade: null, ids: itens.map((i) => i.id), listaId: null });
    expect(await pediu('mandar', { assunto: 'bebida' })).toMatchObject({ assunto: 'bebida', ids: null });
    expect(await pediu('mandar', { assunto: 'janela', pronta: true })).toMatchObject({ assunto: 'conta' });
    expect(await pediu('lembrar', { assunto: 'resposta', listaId: uuid(8020) })).toMatchObject({ assunto: 'lembrete', listaId: uuid(8020) });
  });

  it('"Ver na tela" abre o assunto; "Agora não" cala só este aviso, até a hora de voltar', async () => {
    const m = montar({ aviso: daCerveja });
    await m.tocar('ver');
    expect(m.ultima()).toMatchObject({ texto: TOQUE.ver, link: { titulo: 'Abrir no Regem', url: expect.stringMatching(new RegExp(`/notas\\?aba=conferencia&produto=${caso('puro').id}$`)) } });
    const conta = montar({ aviso: { tipo: 'fiscal_datas', dados: { assunto: 'conta', pronta: true } } });
    await conta.tocar('ver');
    expect(conta.ultima()).toMatchObject({ texto: TOQUE.verAConta, link: { url: expect.stringMatching(/\/notas\?aba=conta$/) } });

    await m.tocar('depois');
    expect(m.preferencia.calar).toHaveBeenCalledWith(m.e, expect.objectContaining({ escopo: 'caso', alvo: AVISO, motivo: 'agora_nao' }));
    expect(m.preferencia.anotar).toHaveBeenCalledWith(m.e, { sinal: 'adiou', onde: 'whatsapp', assunto: 'fiscal_trava', ref: AVISO });
    expect(m.ultima().texto).toMatch(/^Certo\. Volto a falar disso amanhã, às 08:30/);
  });

  it('a recusa do serviço vai com o motivo; a falha não deixa a pessoa sem resposta', async () => {
    const m = montar({ aviso: daCerveja });
    m.conferencia.telas.produto.mockRejectedValueOnce(recusa('Produto não encontrado.', 'PRODUTO_NAO_ENCONTRADO'));
    await m.tocar('corrigir');
    expect(m.ultima().texto).toBe('Produto não encontrado.');
    m.conferencia.telas.produto.mockRejectedValueOnce(new Error('conexão perdida'));
    expect(await m.tocar('corrigir')).toBe(true);
    expect(m.ultima().texto).toBe(TOQUE.falhou);
  });
});

describe('"Pedir ao presidente", no toque do gerente', () => {
  const id = caso('smash').id;

  it('pede pela mesma porta da tela, na loja dele e com a versão de agora; "Deixa" não pede', async () => {
    const m = montar({ nivel: 'gerente' });
    await m.tocar('pedir', id);
    expect(m.conferencia.pedido.pedir).toHaveBeenCalledWith(expect.objectContaining({ categoria: 'gerente', unidadeId: LOJA }), LOJA, id, { versao: produto('smash').versao });
    expect(m.ultima().texto).toBe('Pedido feito.');
    await m.tocar('deixa', id);
    expect(m.ultima().texto).toBe(TOQUE.deixa);
    expect(m.conferencia.pedido.pedir).toHaveBeenCalledTimes(1);
  });

  it('a permissão é a de agora: quem a perdeu depois da pergunta não pede (V130)', async () => {
    const m = montar({ nivel: 'gerente', escopo: { permissoes: {} } });
    expect(await m.tocar('pedir', id)).toBe(true);
    expect(m.ultima().texto).toBe(TOQUE.semPermissao);
    expect(m.conferencia.telas.produto).not.toHaveBeenCalled();
    expect(m.conferencia.pedido.pedir).not.toHaveBeenCalled();
  });

  it('o produto de outra empresa passa adiante, e a recusa vai com o motivo', async () => {
    const m = montar({ nivel: 'gerente' });
    expect(await m.s.tocou(`fisc:pedir:${id}`, { ...m.quem, vinculos: [{ ...m.quem.vinculos[0], tenantId: uuid(8099) }] })).toBe(false);
    m.conferencia.pedido.pedir.mockRejectedValueOnce(recusa('Quem corrige é você: não precisa pedir.', 'VOCE_CORRIGE'));
    await m.tocar('pedir', id);
    expect(m.ultima().texto).toBe('Quem corrige é você: não precisa pedir.');
  });

  it('a oferta que acompanha a recusa do perfil é a mesma, e só ao gerente que diz o produto', async () => {
    const loja = { atual: null, nome: 'Loja Centro' };
    const g = montar({ nivel: 'gerente' });
    expect(await g.s.ofertaAoGerente(g.e, { produtoFiscal: 'smash' }, loja)).toMatchObject({ botoes: [botaoDoFiscal('pedir', id, 'Pedir ao presidente'), expect.anything()] });
    for (const produtoFiscal of ['', undefined, 'refrigerante', 'lasanha', 'chope']) expect(await g.s.ofertaAoGerente(g.e, { produtoFiscal }, loja)).toBeNull();
    const p = montar();
    expect(await p.s.ofertaAoGerente(p.e, { produtoFiscal: 'smash' }, loja)).toBeNull();
    const sem = montar({ nivel: 'gerente', escopo: { permissoes: {} } });
    expect(await sem.s.ofertaAoGerente(sem.e, { produtoFiscal: 'smash' }, loja)).toBeNull();
  });
});

describe('o que a IA recebe', () => {
  const presidente = { nivel: 'presidente', verValores: true };

  it('até 12 produtos de cada situação; a contagem é a inteira', () => {
    const l = lista(true);
    const muitos = Array.from({ length: 30 }, (_, i) => ({ nome: `Produto ${i}`, mudancas: mudancasDoProduto(produto('puro')), situacao: 'trava' }));
    const r: any = sobreANota({ ...l, itens: muitos, situacoes: [{ chave: 'trava', total: 30 }], corrigirJunto: { total: 30, itens: muitos } }, MARCO, presidente, HOJE);
    expect([r.aNotaNaoSaiCom.length, r.quantos.aNotaNaoSai, r.oContadorConfirmou.length, r.paraCorrigirOsConfirmados]).toEqual([12, 30, 12, 'enviar 30']);
    expect((sobreABebida(BEBIDA as any, true) as any).bebida).toMatchObject({ maisItens: 2, faltaAAliquotaEm: ['Loja Sul'], impostoAMais: 456.78 });
  });

  it('a receita dos 12 meses: o detalhe só para quem vê valores', () => {
    const falta = (verValores: boolean) => (sobreOMarco(MARCO, verValores) as any).lojas[0].falta;
    expect(falta(true)[0]).toEqual({ item: 'Receita dos 12 meses', detalhe: 'Informada em 11/2026: R$ 1.440.000,00.' });
    expect(falta(false)[0]).toEqual({ item: 'Receita dos 12 meses' });
    expect(falta(false)[1]).toHaveProperty('detalhe');
  });

  it('sem conta e sem bebida: diz por quê e onde resolver', () => {
    expect(sobreABebida({ aplica: false, motivo: 'É do Simples Nacional.' }, true)).toEqual({ bebida: null, observacao: 'É do Simples Nacional.' });
    const sem = { situacao: 'falta_receita', titulo: 'Falta a receita dos 12 meses', texto: 'Informe na configuração.', onde: { texto: 'Financeiro › Configuração', rota: '/fiscal-config' }, janela: null };
    expect(sobreAConta(sem as any, true)).toEqual({
      conta: null, observacao: 'Falta a receita dos 12 meses. Informe na configuração.', ondeResolver: 'Financeiro › Configuração', janela: null,
    });
    expect((sobreAConta(CONTA as any, true) as any).conta).toMatchObject({ porDentroComoHoje: 12939.49, porForaComTodasAsCompras: 16419.41 });
  });
});
