// O arquivo do governo na conversa (G3): quem pode mandar, o que é lido, o cartão com a proposta, a resposta da lista do Banco Central e o que
// se guarda depois do toque. A leitura é de mentira; as frases, as propostas e as recusas são as de verdade.
import { ConflictException, HttpException, Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { ItemComparado } from '../governo/leitura-do-relatorio';
import { sha256 } from '../vencimentos/arquivo-do-papel';
import { pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { TEXTOS_DAS_ACOES } from './mister-acoes';
import { TEXTOS_DO_GOVERNO_NO_MISTER as T } from './mister-acoes-governo';
import { CABE_COM_BOTOES } from './mister-contas';
import type { EscopoDoMister } from './mister-ferramentas.service';
import { TEXTOS_DO_PAPEL_DO_GOVERNO as P } from './mister-governo-foto';
import { MisterGovernoPapelService } from './mister-governo-papel.service';
import { as, certidaoDeTeste, EMPRESA, HOJE, idDa, LOJA, PAULO, retratoDeTeste, uuid } from './mister-governo.teste-spec';

const PROPOSTA = uuid(6902);
const TELEFONE = '5521900000001';
const QUEM = { tenantId: EMPRESA, colaboradorId: PAULO, telefone: TELEFONE } as any;
const PDF_DA_FEDERAL = pdfDeTeste([['CERTIDAO NEGATIVA DE DEBITOS RELATIVOS AOS TRIBUTOS FEDERAIS', 'Codigo de controle: ABCD.1234']]);
const PDF_DO_BC = pdfDeTeste([['Registrato', 'Relatorio de Contas e Relacionamentos em Bancos']]);

const LIDA = {
  situacao: 'lida', digitar: true, motivo: null, dia: null, outra: null, confere: [{ oQue: 'cnpj', estado: 'ok', frase: 'O CNPJ é o da empresa.', code: null }],
  leitura: { tipo: 'federal', resultado: 'negativa', cnpj: '12.345.678/0001-95', emitidaEm: HOJE, valeAte: '2027-06-20', tipoNome: null, numero: 'ABCD.1234' },
  certidao: { id: idDa('federal'), tipo: 'federal', loja: null },
};
const item = (banco: string, conhecida: boolean | null): ItemComparado => ({ especie: 'conta', banco, tipo: 'Conta corrente', desde: '2020-03-10', conhecida });
const RELATORIO = { situacao: 'lido', itens: [item('Banco Exemplo', true), item('Financeira Exemplo', null)], traz: ['conta'], contas: 2, bancos: 2, dividas: 0, temAnterior: true, continua: null, encerradas: 0, semLer: 0, cnpjConferido: true };

type Cena = {
  nivel?: 'presidente' | 'gerente';
  semModulo?: boolean;
  /** A proposta da lista que espera a resposta. */
  proposta?: Record<string, unknown> | null;
  /** Entre a leitura e a gravação, a proposta foi respondida por outro toque. */
  respondidaNoMeio?: boolean;
  sessao?: boolean;
  /** A lista guardada antes. */
  guardada?: Record<string, unknown>[];
  /** O que o WhatsApp devolve ao baixar o arquivo de novo. */
  deNovo?: Buffer | null;
};

function montar(cena: Cena = {}) {
  const nivel = cena.nivel ?? 'presidente';
  const e = { tenantId: EMPRESA, colaboradorId: PAULO, nome: 'Paulo Exemplo', nivel, lojas: [LOJA], presa: null, permissoes: null, verValores: true } as unknown as EscopoDoMister;
  const governo = {
    retrato: jest.fn(async () => retratoDeTeste({ certidoes: [certidaoDeTeste('federal', { papel: { emitidaEm: HOJE, valeAte: '2027-06-20' } })] })),
    relatorio: { ler: jest.fn(async (..._a: any[]): Promise<any> => RELATORIO) },
    certidoes: {
      ler: jest.fn(async (..._a: any[]): Promise<any> => LIDA), enviar: jest.fn(async (..._a: any[]): Promise<any> => ({})),
      naoSaiu: jest.fn(async (..._a: any[]): Promise<any> => ({ certidao: { contador: { nome: 'Rita' } } })),
    },
    caixas: { relatorio: jest.fn(async (..._a: any[]): Promise<any> => ({ caixa: { lembrete: '2027-03-22' } })) },
  };
  const enviadas: any[] = [];
  const consultas: { sql: string; params: unknown[] }[] = [];
  const propostas = {
    gravarDaConversa: jest.fn(async (..._a: any[]): Promise<any> => ({ id: PROPOSTA, venceEm: '2026-12-25T18:00:00Z' })), sessaoPendente: jest.fn(async () => cena.sessao ?? false),
    responder: jest.fn(async (..._a: any[]) => true),
  };
  const dialeto = new PgDialect();
  const db = {
    execute: jest.fn(async (consulta: SQL) => {
      const { sql: escrito, params } = dialeto.sqlToQuery(consulta);
      consultas.push({ sql: escrito, params });
      const rows = escrito.includes('governo_bc_item') ? (cena.guardada ?? [])
        : escrito.includes('update mister_proposta') ? (cena.respondidaNoMeio ? [] : [{ id: PROPOSTA }])
        : escrito.includes('from mister_proposta') ? (cena.proposta && params.includes(EMPRESA) ? [cena.proposta] : [])
        : [];
      return { rows };
    }),
  };
  const s = new MisterGovernoPapelService(
    db as any, { escopo: async () => e } as any, propostas as any,
    {
      enviar: async (telefone: string, m: any, guardar?: any) => void enviadas.push({ telefone, ...m, guardar }),
      baixarMidia: async () => { if (cena.deNovo === null) throw new Error('410'); return { buffer: cena.deNovo ?? PDF_DA_FEDERAL, mime: 'application/pdf' }; },
    } as any,
    { get: () => { if (cena.semModulo) throw new Error('Nest could not find GovernoMisterService'); return governo; } } as any,
  );
  const foto = (buffer: Buffer, mais: Record<string, unknown> = {}) => ({ id: '123456789', buffer, em: as(HOJE), legenda: null, encaminhada: false, ...mais }) as any;
  const quemTocou = { telefone: TELEFONE, wamid: 'wamid.1', vinculos: [{ tenantId: EMPRESA, colaboradorId: PAULO, unidadeId: null, nivel, empresa: 'x' }] } as any;
  return {
    s, e, governo, propostas, enviadas, consultas, quemTocou, foto,
    chegou: (buffer: Buffer, mais: Record<string, unknown> = {}) => s.antesDeLer(QUEM, foto(buffer, mais)),
    guardar: (procedimento: string, parametros: any) => s.executar(governo as any, { id: PROPOSTA, procedimento, parametros }, e, 'chave-1'),
    ultima: () => enviadas.at(-1),
  };
}

const chaveDeAntes = process.env.CERTIDOES_E_CAIXAS;
let erros: jest.SpyInstance;
beforeEach(() => {
  process.env.CERTIDOES_E_CAIXAS = '1';
  jest.useFakeTimers({ now: as(HOJE, '15:21') });
  erros = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (chaveDeAntes === undefined) delete process.env.CERTIDOES_E_CAIXAS;
  else process.env.CERTIDOES_E_CAIXAS = chaveDeAntes;
});

describe('o arquivo que chega', () => {
  it('com a frente desligada ou sem o módulo, segue como qualquer arquivo', async () => {
    delete process.env.CERTIDOES_E_CAIXAS;
    const desligado = montar();
    expect([await desligado.chegou(PDF_DA_FEDERAL), desligado.s.ligado(), desligado.enviadas]).toEqual([null, false, []]);
    process.env.CERTIDOES_E_CAIXAS = '1';
    expect(await montar({ semModulo: true }).chegou(PDF_DA_FEDERAL)).toBeNull();
  });

  it('o PDF diz sozinho o que é, sem a leitura geral; a foto e o que não é do governo seguem o caminho deles', async () => {
    const m = montar();
    expect(await m.chegou(pdfDeTeste([['Boleto de energia']]))).toBeNull();
    expect(await m.chegou(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(m.governo.certidoes.ler).not.toHaveBeenCalled();
    expect(await m.chegou(PDF_DA_FEDERAL)).toBe('tratada');
    expect(await m.chegou(PDF_DO_BC)).toBe('tratada');
    expect([m.governo.certidoes.ler.mock.calls.length, m.governo.relatorio.ler.mock.calls.length]).toEqual([1, 1]);
    // O teto do dia vale para o que chega pela conversa também.
    expect(m.governo.certidoes.ler.mock.calls[0][4]).toEqual({ conferirTeto: true });
  });

  it('o cartão da certidão: a proposta de 72 horas guarda o arquivo pelo resumo dele, e a memória não leva o que estava escrito', async () => {
    const m = montar();
    await m.chegou(PDF_DA_FEDERAL);
    const [tenant, loja, , procedimento, nivel, parametros, prazo] = m.propostas.gravarDaConversa.mock.calls[0];
    expect([tenant, loja, procedimento, nivel, prazo]).toEqual([EMPRESA, null, 'guardar_certidao', 'botao', 72 * 60]);
    expect(parametros).toMatchObject({ midia: '123456789', hash: sha256(PDF_DA_FEDERAL), certidao: idDa('federal'), colaboradorId: PAULO, nivel: 'presidente' });
    expect(m.ultima()).toMatchObject({
      texto: expect.stringMatching(/^Li: certidão federal negativa, CNPJ 12\.345\.678\/0001-95, emitida hoje, vale até 20\/06\/2027\.[\s\S]+Guardo em Vencimentos\? A pergunta vale por 72 horas\.$/),
      botoes: [{ id: `prop:${PROPOSTA}:sim`, titulo: 'Guardar' }, { id: `prop:${PROPOSTA}:nao`, titulo: 'Corrigir' }],
    });
    expect(m.ultima().guardar.texto).not.toMatch(/12\.345|20\/06|ABCD/);
    expect(m.governo.certidoes.enviar).not.toHaveBeenCalled();
  });

  it('o que ela escreveu junto vai à IA com a nota; o encaminhado, não', async () => {
    const m = montar();
    expect(await m.chegou(PDF_DA_FEDERAL, { legenda: 'está em dia?' })).toEqual({ nota: expect.stringContaining('Não repita o cartão'), visto: expect.objectContaining({ resumo: 'um papel do governo' }) });
    expect(await m.chegou(PDF_DA_FEDERAL, { legenda: 'está em dia?', encaminhada: true })).toBe('tratada');
  });

  it('o da gerência não é lido nem guardado', async () => {
    const m = montar({ nivel: 'gerente' });
    expect(await m.chegou(PDF_DA_FEDERAL)).toBe('tratada');
    expect([m.ultima().texto, m.governo.certidoes.ler.mock.calls, m.propostas.gravarDaConversa.mock.calls]).toEqual([P.gerente, [], []]);
  });

  it('de perto não era certidão: devolve ao caminho de todo arquivo, sem dizer nada', async () => {
    const m = montar();
    m.governo.certidoes.ler.mockResolvedValueOnce({ situacao: 'nao_e_certidao', digitar: true, motivo: 'x', dia: null, leitura: null, certidao: null, outra: null, confere: [] });
    expect([await m.chegou(PDF_DA_FEDERAL), m.enviadas]).toEqual([null, []]);
  });

  it('a recusa da tela é a frase dela; a já guardada abre no lugar; o erro não leva o papel ao log', async () => {
    const m = montar();
    m.governo.certidoes.ler.mockRejectedValueOnce(new HttpException({ message: 'O limite de leituras de hoje acabou.', code: 'TETO' }, 400));
    expect(await m.chegou(PDF_DA_FEDERAL)).toBe('tratada');
    expect(m.ultima().texto).toContain('O limite de leituras de hoje acabou.');
    m.governo.certidoes.ler.mockRejectedValueOnce(new ConflictException({ message: 'Este arquivo já está guardado.', code: 'JA_GUARDADA', details: { certidaoId: idDa('federal') } }));
    await m.chegou(PDF_DA_FEDERAL);
    expect(m.ultima().link.url).toContain(`/vencimentos?certidao=${idDa('federal')}`);
    m.governo.certidoes.ler.mockRejectedValueOnce(new Error('invalid input: 12.345.678/0001-95 ABCD.1234'));
    await m.chegou(PDF_DA_FEDERAL);
    expect(m.ultima().texto).toBe(P.falhou);
    expect(JSON.stringify(erros.mock.calls)).not.toMatch(/12\.345|ABCD/);
  });

  it('demorando, a pessoa sabe que está lendo; e o mesmo arquivo já confirmado não vira outra pergunta', async () => {
    const m = montar();
    let ler!: (v: unknown) => void;
    m.governo.certidoes.ler.mockReturnValueOnce(new Promise((r) => (ler = r)) as any);
    const fim = m.chegou(PDF_DA_FEDERAL);
    await jest.advanceTimersByTimeAsync(12_000);
    expect(m.enviadas.map((x) => x.texto)).toEqual([P.lendo]);
    m.propostas.gravarDaConversa.mockResolvedValueOnce(null);
    ler(LIDA);
    await fim;
    expect(m.ultima().texto).toBe(P.guardando);
  });

  it('a lista comprida vai em mais de uma mensagem, cada uma no tamanho, com os botões só na última', async () => {
    const m = montar();
    m.governo.relatorio.ler.mockResolvedValueOnce({ ...RELATORIO, itens: Array.from({ length: 40 }, (_, i) => item(`Banco Exemplo Número ${i}`, null)), contas: 40, bancos: 40 });
    await m.chegou(PDF_DO_BC);
    expect(m.enviadas.length).toBeGreaterThan(1);
    for (const x of m.enviadas) expect(x.texto.length).toBeLessThanOrEqual(CABE_COM_BOTOES);
    expect(m.enviadas.filter((x) => x.botoes)).toEqual([m.ultima()]);
    expect(m.ultima().botoes.map((b: any) => b.titulo)).toEqual(['São nossas', 'Não conheço uma']);
  });
});

describe('a resposta da lista do Banco Central', () => {
  const PROPOSTA_DA_LISTA = { tenantId: EMPRESA, dono: PAULO, novas: 1, aberta: true };

  it('"É nossa" e "Não conheço": a resposta entra na proposta, e só então ela é autorizada', async () => {
    const m = montar({ proposta: PROPOSTA_DA_LISTA });
    expect(await m.s.responderALista('desconheco', PROPOSTA, m.quemTocou)).toBe(true);
    expect(m.consultas.at(-1)!.params).toContain('{"resposta":"desconheco"}');
    expect(m.propostas.responder).toHaveBeenCalledWith(`prop:${PROPOSTA}:sim`, m.quemTocou);
    expect(m.enviadas).toEqual([]);
  });

  it('com várias, o botão não diz qual: pergunta o nome, e nada muda', async () => {
    const m = montar({ proposta: { ...PROPOSTA_DA_LISTA, novas: 3 } });
    await m.s.responderALista('desconheco', PROPOSTA, m.quemTocou);
    expect([m.ultima().texto, m.propostas.responder.mock.calls]).toEqual([P.qualDelas, []]);
    await m.s.responderALista('nossas', PROPOSTA, m.quemTocou);
    expect(m.propostas.responder).toHaveBeenCalledTimes(1);
  });

  it('a de outra pessoa, a vencida, a respondida no meio e a que espera o PIN não são autorizadas', async () => {
    for (const [cena, texto] of [
      [{ proposta: { ...PROPOSTA_DA_LISTA, dono: uuid(6666) } }, TEXTOS_DAS_ACOES.naoDisponivel], [{ proposta: { ...PROPOSTA_DA_LISTA, aberta: false } }, P.venceu],
      [{ proposta: PROPOSTA_DA_LISTA, respondidaNoMeio: true }, P.venceu], [{ proposta: PROPOSTA_DA_LISTA, sessao: true }, undefined],
    ] as [Cena, string | undefined][]) {
      const m = montar(cena);
      expect(await m.s.responderALista('nossas', PROPOSTA, m.quemTocou)).toBe(true);
      expect([m.ultima()?.texto, m.propostas.responder.mock.calls]).toEqual([texto, []]);
    }
    const deOutra = montar({ proposta: null });
    expect(await deOutra.s.responderALista('nossas', PROPOSTA, deOutra.quemTocou)).toBe(false);
  });

  it('por escrito: a lista que espera esta pessoa, com o nome que ela disse; sem lista nenhuma, pede o PDF', async () => {
    const m = montar({ proposta: { parametros: { midia: '1', traz: ['conta'], itens: RELATORIO.itens } } });
    expect(await m.s.prepararALista(m.e, ['Financeira Exemplo'], HOJE)).toMatchObject({ parametros: { novas: 0, itens: [{ conhecida: true }, { conhecida: false }] } });
    expect(m.consultas[0].params).toEqual(expect.arrayContaining([EMPRESA, PAULO]));
    expect(await montar({ proposta: null }).s.prepararALista(m.e, [], HOJE)).toEqual({ erro: T.semLista });
  });
});

describe('guardar, depois do toque', () => {
  const DA_CERTIDAO = { midia: '123456789', hash: sha256(PDF_DA_FEDERAL), certidao: idDa('federal'), lido: { emitidaEm: HOJE, valeAte: '2027-06-20', numero: 'ABCD.1234' } };

  it('a certidão: o mesmo arquivo, com os campos que a mensagem mostrou; depois, eles saem da proposta', async () => {
    const m = montar();
    expect(await m.guardar('guardar_certidao', DA_CERTIDAO)).toEqual({ feita: true, texto: 'Guardei em Vencimentos: certidão federal, vale até 20/06/2027.' });
    expect(m.governo.certidoes.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ colaboradorId: PAULO }), idDa('federal'), { chave: 'chave-1', ...DA_CERTIDAO.lido }, { buffer: PDF_DA_FEDERAL, originalname: 'certidao-pelo-mister' }, expect.any(Date),
    );
    expect(m.consultas.at(-1)!.sql).toContain("parametros - 'lido'");
    m.governo.retrato.mockRejectedValueOnce(new Error('caiu'));
    expect(await m.guardar('guardar_certidao', DA_CERTIDAO)).toEqual({ feita: true, texto: P.guardada });
  });

  it('o arquivo que mudou ou não baixou de novo não é guardado', async () => {
    for (const deNovo of [PDF_DO_BC, null]) {
      const m = montar({ deNovo });
      expect(await m.guardar('guardar_certidao', DA_CERTIDAO)).toEqual({ feita: false, texto: `${P.semArquivo}.` });
      expect(m.governo.certidoes.enviar).not.toHaveBeenCalled();
    }
  });

  it('o "não saiu", com o dia e o motivo da tela do órgão', async () => {
    const m = montar();
    expect((await m.guardar('certidao_nao_saiu', { certidao: idDa('fgts'), dia: '2026-12-18', motivo: 'A tela do órgão não disse o motivo.' })).texto).toMatch(/^Anotado: ela não saiu em 18\/12\/2026\. A pergunta pronta para o contador/);
    expect(m.governo.certidoes.naoSaiu).toHaveBeenCalledWith(expect.anything(), idDa('fgts'), { chave: 'chave-1', dia: '2026-12-18', motivo: 'A tela do órgão não disse o motivo.' }, expect.any(Date));
  });

  it('a lista: a resposta do toque vale para as novas; sem resposta, nada é guardado; a parte que não veio continua como está', async () => {
    const m = montar({ guardada: [{ dia: '2026-10-02', especie: 'divida', banco: 'Financeira Guardada', tipo: 'Empréstimo', desde: null, conhecida: true }] });
    const lista = { midia: '1', traz: ['conta'], itens: RELATORIO.itens };
    expect(await m.guardar('guardar_lista_do_bc', lista)).toEqual({ feita: false, texto: `${P.faltaResponder}.` });
    expect(m.governo.caixas.relatorio).not.toHaveBeenCalled();
    expect((await m.guardar('guardar_lista_do_bc', { ...lista, resposta: 'nossas' })).texto).toContain('O próximo lembrete é segunda, 22/03/2027.');
    expect(m.governo.caixas.relatorio.mock.calls[0][1]).toMatchObject({ chave: 'chave-1', resultado: 'nada', itens: [{ banco: 'Banco Exemplo' }, { banco: 'Financeira Exemplo', conhecida: true }, { banco: 'Financeira Guardada' }] });
    expect((await m.guardar('guardar_lista_do_bc', { ...lista, resposta: 'desconheco' })).texto).toContain('Pode ser conta aberta no nome da empresa');
    expect(m.governo.caixas.relatorio.mock.calls[1][1]).toMatchObject({ resultado: 'estranho' });
  });
});
