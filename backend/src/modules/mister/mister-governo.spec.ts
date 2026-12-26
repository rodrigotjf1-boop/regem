// As certidões, as caixas do governo e o Diário pela conversa (G3): quem pode o quê, o que cada toque faz, o que fica anotado e o que a recusa
// diz. Os serviços da tela aqui são de mentira; as frases e as contas são as de verdade. Com o banco, em `mister-governo-pg.spec.ts`.
import { ConflictException, HttpException, Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { fichaDaCaixa } from '../governo/caixas.regras';
import { fichaDaCertidao } from '../governo/certidoes.regras';
import { TEXTOS_DO_GOVERNO_NO_MISTER as T, type ParametrosDoGoverno } from './mister-acoes-governo';
import { DOCUMENTO_PEDE_PIN, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterGovernoService, TEXTOS_DO_TOQUE_DO_GOVERNO as D } from './mister-governo.service';
import { as, certidaoDeTeste, EMPRESA, HOJE, idDa, LOJA, PAULO, publicacaoDeTeste, retratoDeTeste, tarefaDeTeste, uuid } from './mister-governo.teste-spec';
import { presidenteRecebe } from './presidente-recebe';

jest.mock('./presidente-recebe', () => ({ presidenteRecebe: jest.fn(async () => true) }));

const AVISO = uuid(6901);
const PROPOSTA = uuid(6902);
const TELEFONE = '5521900000001';
const RETRATO = retratoDeTeste({
  certidoes: [certidaoDeTeste('federal', { papel: { emitidaEm: '2026-11-10', valeAte: '2027-05-09' } })], publicacoes: [publicacaoDeTeste()], tarefas: [tarefaDeTeste()],
});

type Cena = {
  nivel?: 'presidente' | 'gerente' | 'supervisao';
  escopo?: Partial<EscopoDoMister>;
  /** O módulo do governo não está nesta API. */
  semModulo?: boolean;
  /** O WhatsApp do Mister ligado por QR Code: sem botões. */
  qr?: boolean;
  aviso?: Record<string, unknown> | null;
  situacao?: string;
  /** O que o presidente liberou para a gerência. */
  liberadas?: { tipo: string; loja: string | null; venceEm: string | null }[];
  contadorConta?: boolean;
  /** O PIN da sessão falta: o link dele sai no lugar da resposta. */
  sessao?: boolean;
  naTela?: boolean;
};

function montar(cena: Cena = {}) {
  const nivel = cena.nivel ?? 'presidente';
  const e = {
    tenantId: EMPRESA, colaboradorId: PAULO, empresa: 'Exemplo Alimentos', nome: 'Paulo Exemplo', nivel, lojas: [LOJA], lojaUnica: true, presa: null, semLoja: false, permissoes: null,
    verValores: true, pinPendente: false, ...cena.escopo,
  } as unknown as EscopoDoMister;
  const olhou = { repetido: false, caixa: { lembrete: '2027-01-01', faixa: { texto: 'Falta o contador abrir.' } } };
  const link = 'https://wa.me/5521900000009?text=oi';
  const governo = {
    retrato: jest.fn(async () => RETRATO),
    publicacao: jest.fn(async (_t: string, id: string) => RETRATO.publicacoes.find((p) => p.id === id) ?? null),
    olha: jest.fn(async () => true),
    certidoes: {
      listar: jest.fn(async () => ({ hoje: HOJE, itens: cena.liberadas ?? [] })),
      detalhe: jest.fn(async () => {
        const f = fichaDaCertidao('federal', { cnpj: '12.345.678/0001-95', estado: null, cidade: null });
        return { tipo: 'federal', loja: null, comoTirar: { passos: f.passos, endereco: f.endereco } };
      }),
      perguntarAoContador: jest.fn(async (): Promise<any> => ({ link, mensagem: 'Oi, Rita. A certidão não saiu.', para: { quem: 'contador', nome: 'Rita Exemplo', temWhatsapp: true } })),
    },
    caixas: {
      olhada: jest.fn(async (..._a: any[]): Promise<any> => olhou),
      relatorio: jest.fn(async (..._a: any[]): Promise<any> => olhou),
      perguntar: jest.fn(async (): Promise<any> => ({ link, mensagem: 'Oi. Já abriu?', para: { quem: 'advogado', nome: null, temWhatsapp: false } })),
      detalhe: jest.fn(async (_u: any, caixa: any) => ({ comoOlhar: { passos: fichaDaCaixa(caixa, 'presidente').passos, endereco: fichaDaCaixa(caixa, 'presidente').endereco } })),
    },
    diario: { daEmpresa: jest.fn(async (..._a: any[]) => ({})), naoE: jest.fn(async (..._a: any[]) => ({ outras: 1 })) },
    tarefas: { marcar: jest.fn(async (..._a: any[]) => ({})) },
  };

  const enviadas: any[] = [];
  const consultas: { sql: string; params: unknown[] }[] = [];
  const propostas = {
    gravarDaConversa: jest.fn(async (..._a: any[]): Promise<any> => ({ id: PROPOSTA, venceEm: '2026-12-22T19:21:00Z' })), sessaoPendente: jest.fn(async () => cena.sessao ?? false),
  };
  const papel = {
    prepararALista: jest.fn(async (..._a: any[]): Promise<any> => ({ alvo: 'bc:1', resumo: 'x', parametros: {} })), responderALista: jest.fn(async (..._a: any[]) => true),
    executar: jest.fn(async (..._a: any[]) => ({ feita: true, texto: 'Guardei.' })),
  };
  const preferencia = { calar: jest.fn(async (..._a: any[]) => undefined), anotar: jest.fn(async (..._a: any[]) => undefined) };
  const dialeto = new PgDialect();
  const aviso = cena.aviso && { id: AVISO, tenantId: EMPRESA, tipo: 'governo_caixa', situacao: cena.situacao ?? 'aberto', dados: cena.aviso };
  const db: any = {
    execute: jest.fn(async (consulta: SQL) => {
      const { sql: escrito, params } = dialeto.sqlToQuery(consulta);
      consultas.push({ sql: escrito, params });
      const rows = escrito.includes('from governo_ajuste') ? [{ versao: 1, nomesConfirmadosEm: null, respostaDoContador: cena.contadorConta ?? true }]
        : escrito.includes('from mister_proposta') ? [{ procedimento: 'caixa_olhada', parametros: { espera: 'prazo', caixa: 'receita' } }]
        : /from mister_aviso where id/.test(escrito) ? (aviso && params.includes(AVISO) && params.includes(EMPRESA) ? [aviso] : [])
        : [{ em: '2026-12-25T12:00:00Z' }];
      return { rows };
    }),
    transaction: (f: any) => f(db),
  };
  const s = new MisterGovernoService(
    db, { escopoDaTela: async () => e, registrarCertidoesECaixas: () => undefined, registrarAndamento: () => undefined } as any, propostas as any,
    { semJanela: async () => !!cena.qr, enviar: async (telefone: string, m: any) => void enviadas.push({ telefone, ...m }) } as any, papel as any, undefined, preferencia as any, undefined,
    { get: () => { if (cena.semModulo) throw new Error('Nest could not find GovernoMisterService'); return governo; } } as any,
  );
  const quem = { telefone: TELEFONE, wamid: cena.naTela ? null : 'wamid.1', vinculos: [{ tenantId: EMPRESA, colaboradorId: PAULO, unidadeId: null, nivel, empresa: 'Exemplo Alimentos' }] } as any;
  return {
    s, e, governo, propostas, papel, preferencia, enviadas, consultas, quem,
    perguntar: (en: Record<string, unknown> = {}) => s.consulta(e, en, { atual: null, nome: '' }),
    preparar: (c: ParametrosDoGoverno, falas: string[] = []) => s.preparar(e, c, falas),
    executar: (procedimento: string, parametros: any = {}) => s.executar({ id: PROPOSTA, procedimento, parametros }, e),
    tocar: (botao: string, alvo = AVISO) => s.tocou(`gov:${botao}:${alvo}`, quem),
    ultima: () => enviadas.at(-1),
    gravou: () => consultas.filter((c) => /^\s*insert into mister_aviso/.test(c.sql)),
  };
}
const titulosDe = (m: any): string[] => (m.botoes ?? []).map((b: any) => b.titulo);
const recusaDaTela = (message: string, code: string, details?: unknown) => new HttpException({ message, code, details }, 400);

const chaveDeAntes = process.env.CERTIDOES_E_CAIXAS;
let erros: jest.SpyInstance;
beforeEach(() => {
  process.env.CERTIDOES_E_CAIXAS = '1';
  jest.useFakeTimers({ now: as(HOJE, '15:21') });
  erros = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  (presidenteRecebe as jest.Mock).mockClear().mockResolvedValue(true);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  if (chaveDeAntes === undefined) delete process.env.CERTIDOES_E_CAIXAS;
  else process.env.CERTIDOES_E_CAIXAS = chaveDeAntes;
});

describe('com a frente desligada, ou no servidor da loja', () => {
  it.each([
    ['sem a chave', () => delete process.env.CERTIDOES_E_CAIXAS, {}], ['sem o módulo', () => undefined, { semModulo: true }],
  ])('%s: tudo recusa, e nada é lido nem gravado', async (_nome, desligar, cena) => {
    desligar();
    const m = montar({ ...cena, aviso: { assunto: 'caixa', caixa: 'receita' } });
    expect(await m.perguntar()).toEqual({ ok: false, dados: { erro: T.indisponivel } });
    expect(await m.preparar({ acao: 'publicacao_da_empresa', publicacao: uuid(6200) })).toEqual({ erro: T.indisponivel });
    expect(await m.s.emAndamento(m.e)).toEqual([]);
    expect(await m.executar('caixa_olhada', { caixa: 'receita' })).toEqual({ feita: false, texto: expect.stringContaining('Nada foi feito') });
    expect(m.consultas).toEqual([]);
    await m.tocar('nada');
    expect(m.ultima().texto).toBe(T.indisponivel);
    expect(m.governo.caixas.olhada).not.toHaveBeenCalled();
  });
});

describe('a consulta', () => {
  it('ao presidente, o que a tela mostra; com o PIN da sessão faltando, nada', async () => {
    expect(await montar().perguntar({ assuntoDoGoverno: 'certidoes' })).toMatchObject({ ok: true, dados: { certidoes: [{ certidao: 'certidão federal', valeAte: 'domingo, 09/05/2027' }] } });
    const semPin = montar({ escopo: { pinPendente: true } as any });
    expect(await semPin.perguntar()).toEqual({ ok: false, dados: { erro: DOCUMENTO_PEDE_PIN } });
    expect(semPin.governo.retrato).not.toHaveBeenCalled();
  });

  it('à gerência: a recusa com o motivo, o que ela tem liberado e a oferta de avisar', async () => {
    const m = montar({ nivel: 'gerente', liberadas: [{ tipo: 'federal', loja: null, venceEm: '2027-05-09' }] });
    const r = await m.perguntar({ certidaoDoGoverno: 'fgts' });
    expect(r).toMatchObject({ ok: false, dados: { motivo: 'perfil' }, mensagens: [{ texto: 'Aviso o presidente que você pediu a certidão do FGTS?', botoes: [{ id: `gov:avisar:${idDa('fgts')}` }, { id: `gov:naoprecisa:${idDa('fgts')}` }] }] });
    expect(JSON.stringify(r)).toContain('Você tem liberada a certidão federal, que vale até 09/05/2027.');
    expect(m.governo.retrato).not.toHaveBeenCalled();
    expect(await m.perguntar({ certidaoDoGoverno: 'federal' })).toMatchObject({ ok: true, dados: { liberadas: expect.stringContaining('federal') } });
  });

  it('das caixas e do Diário não há o que pedir; e só se oferece o aviso que sai', async () => {
    const semOferta = async (cena: Cena, en: Record<string, unknown> = { certidaoDoGoverno: 'fgts' }) => (await montar({ nivel: 'gerente', ...cena }).perguntar(en)) as any;
    for (const assuntoDoGoverno of ['caixas', 'diario', 'tarefas']) expect(await semOferta({}, { assuntoDoGoverno })).not.toHaveProperty('mensagens');
    expect(await semOferta({ qr: true })).not.toHaveProperty('mensagens');
    expect(await semOferta({ qr: true, escopo: { naTela: true } as any })).toHaveProperty('mensagens');
    expect(await semOferta({ nivel: 'supervisao', liberadas: [{ tipo: 'federal', loja: null, venceEm: null }] })).toEqual(expect.not.objectContaining({ mensagens: expect.anything() }));
    (presidenteRecebe as jest.Mock).mockResolvedValue(false);
    expect(await semOferta({})).not.toHaveProperty('mensagens');
  });
});

describe('propor', () => {
  const nada: ParametrosDoGoverno = { acao: 'caixa_olhada', caixa: 'receita', resultado: 'nada', prazo: null, quem: 'presidente' };

  it('só do presidente, sem gravar nada, com o que vale agora', async () => {
    expect(await montar({ nivel: 'gerente' }).preparar(nada)).toEqual({ erro: T.soPresidente });
    const m = montar();
    expect(await m.preparar(nada)).toMatchObject({ unidadeId: null, alvo: 'caixa:receita' });
    expect(await m.preparar({ acao: 'publicacao_da_empresa', publicacao: uuid(6200) })).toMatchObject({ parametros: { versao: 3 } });
    expect(await m.preparar({ acao: 'publicacao_da_empresa', publicacao: uuid(6299) })).toEqual({ erro: T.naoAcheiAPublicacao });
    expect(await m.preparar({ acao: 'publicacao_nao_e', publicacao: uuid(6200), motivo: 'é de outra cidade' }, ['oi'])).toEqual({ erro: T.motivoSemOrigem });
    expect(m.propostas.gravarDaConversa).not.toHaveBeenCalled();
    expect(await montar({ contadorConta: false }).preparar({ ...nada, quem: 'contador' })).toEqual({ erro: T.respostaDesligada });
    await m.preparar({ acao: 'guardar_lista_do_bc', desconhecidas: ['Banco Exemplo'] });
    expect(m.papel.prepararALista).toHaveBeenCalledWith(m.e, ['Banco Exemplo'], HOJE);
  });

  it('o que espera uma palavra dela vai no contexto; a leitura que falha não derruba a conversa', async () => {
    const m = montar();
    expect(await m.s.emAndamento(m.e)).toEqual([expect.stringContaining('até que dia pede resposta')]);
    expect(m.consultas.at(-1)!.params).toEqual(expect.arrayContaining([EMPRESA, PAULO]));
    expect(await montar({ nivel: 'gerente' }).s.emAndamento(montar({ nivel: 'gerente' }).e)).toEqual([]);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    (m.s as any).db.execute = async () => { throw new Error('sem banco'); };
    expect(await m.s.emAndamento(m.e)).toEqual([]);
  });
});

describe('fazer o que a pessoa autorizou', () => {
  it('a olhada e o relatório, pelo serviço da tela, com a mesma chave no dia e outra no dia seguinte', async () => {
    const m = montar();
    const pedido = { caixa: 'trabalho', resultado: 'abri', prazo: '2027-01-08', quem: 'presidente' };
    expect(await m.executar('caixa_olhada', pedido)).toEqual({ feita: true, texto: expect.stringMatching(/^Anotado: mensagem aberta hoje\. Abri uma tarefa com você, até sexta, 08\/01\/2027\./) });
    await m.executar('caixa_olhada', pedido);
    jest.setSystemTime(as('2026-12-23'));
    await m.executar('caixa_olhada', pedido);
    const chaves = m.governo.caixas.olhada.mock.calls.map((c) => c[2].chave);
    expect([chaves[0] === chaves[1], chaves[1] === chaves[2]]).toEqual([true, false]);
    expect(m.governo.caixas.olhada).toHaveBeenLastCalledWith(expect.objectContaining({ colaboradorId: PAULO, categoria: 'presidente' }), 'trabalho', expect.objectContaining({ resultado: 'abri', prazo: '2027-01-08' }));
    await m.executar('caixa_olhada', { caixa: 'banco_central', resultado: 'nada' });
    expect(m.governo.caixas.relatorio).toHaveBeenCalledWith(expect.anything(), { chave: expect.any(String), resultado: 'nada' });
  });

  it('a publicação: a da empresa vira tarefa, e o advogado não recebe nada por aqui; o "não é" só com o motivo', async () => {
    const m = montar();
    expect((await m.executar('publicacao_da_empresa', { publicacao: uuid(6200), versao: 3 })).texto).toMatch(/^Anotado: é da empresa\. Abri uma tarefa com você\. Para mandar ao advogado, abra/);
    expect(m.governo.diario.daEmpresa).toHaveBeenCalledWith(expect.anything(), uuid(6200), { versao: 3, mandarAoAdvogado: false });
    expect(await m.executar('publicacao_nao_e', { publicacao: uuid(6200), versao: 3 })).toEqual({ feita: false, texto: 'falta o motivo. Nada foi anotado.' });
    expect(m.governo.diario.naoE).not.toHaveBeenCalled();
    expect((await m.executar('publicacao_nao_e', { publicacao: uuid(6200), versao: 3, motivo: 'é de outra cidade' })).texto).toContain('Foi junto 1 outra publicação');
  });

  it('a recusa da tela chega com o motivo; o erro de verdade diz onde conferir, e o log não leva o que estava nele', async () => {
    const m = montar();
    m.governo.caixas.olhada.mockRejectedValueOnce(recusaDaTela('Esse dia já passou.', 'PRAZO_PASSOU'));
    expect(await m.executar('caixa_olhada', { caixa: 'receita' })).toEqual({ feita: false, texto: 'esse dia já passou.' });
    m.governo.diario.daEmpresa.mockRejectedValueOnce(new ConflictException({ message: 'x', code: 'MUDOU' }));
    expect((await m.executar('publicacao_da_empresa', {})).texto).toContain('isso mudou depois da mensagem. Nada foi anotado');
    m.governo.diario.naoE.mockRejectedValueOnce(Object.assign(new Error('duplicate key: EXEMPLO ALIMENTOS, processo 0001234'), { code: '23505' }));
    expect(await m.executar('publicacao_nao_e', { motivo: 'é de outra cidade' })).toEqual({ feita: false, texto: 'algo falhou no meio. Confira em Vencimentos › Diário da Justiça antes de pedir de novo.' });
    expect(erros).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(erros.mock.calls)).not.toMatch(/EXEMPLO ALIMENTOS|0001234|outra cidade/);
  });

  it('o que veio de arquivo é do serviço dos papéis', async () => {
    const m = montar();
    expect(await m.executar('guardar_certidao', { certidao: idDa('federal') })).toEqual({ feita: true, texto: 'Guardei.' });
    expect(m.papel.executar).toHaveBeenCalledWith(m.governo, expect.objectContaining({ id: PROPOSTA }), m.e, expect.any(String));
  });
});

describe('os botões do aviso', () => {
  const caixa = (c: string) => ({ assunto: 'caixa', caixa: c });

  it('o de outro assunto, o de outra empresa e o que não existe: não são nossos', async () => {
    const m = montar({ aviso: caixa('receita') });
    expect(await m.s.tocou(`fisc:ver:${AVISO}`, m.quem)).toBe(false);
    expect(await m.tocar('nada', uuid(6999))).toBe(false);
    m.quem.vinculos = [{ ...m.quem.vinculos[0], tenantId: uuid(6666) }];
    expect(await m.tocar('nada')).toBe(false);
    expect(m.enviadas).toEqual([]);
  });

  it('a gerência não toca; o aviso fechado só mostra o caminho; e o botão que não cabe no assunto diz que mudou', async () => {
    const g = montar({ nivel: 'gerente', aviso: caixa('receita') });
    await g.tocar('nada');
    expect(g.ultima().texto).toBe(D.naoESeu);
    const fechado = montar({ aviso: caixa('receita'), situacao: 'resolvido' });
    await fechado.tocar('nada');
    expect(fechado.ultima().texto).toBe(D.jaResolvido);
    await fechado.tocar('caminho');
    expect(fechado.ultima().texto).toMatch(/^Como olhar a caixa postal da Receita:\n1\. /);
    for (const [aviso, botao] of [[{ assunto: 'tarefa', tarefa: uuid(6300) }, 'nada'], [caixa('receita'), 'li'], [caixa('banco_central'), 'nada'], [caixa('banco_central'), 'abri'], [{}, 'ver']] as const) {
      const m = montar({ aviso });
      await m.tocar(botao);
      expect([botao, m.ultima().texto]).toEqual([botao, D.mudou]);
    }
    expect(fechado.governo.caixas.olhada).not.toHaveBeenCalled();
  });

  it('no WhatsApp, o que mostra ou muda algo espera o PIN da sessão; na tela, a pessoa já está dentro do Regem', async () => {
    const m = montar({ aviso: caixa('receita'), sessao: true });
    expect(await m.tocar('nada')).toBe(true);
    expect([m.enviadas, m.governo.caixas.olhada.mock.calls]).toEqual([[], []]);
    const ver = montar({ aviso: { assunto: 'certidao', certidao: idDa('federal') }, sessao: true });
    await ver.tocar('caminho');
    expect(ver.enviadas).toEqual([]);
    await ver.tocar('ver');
    expect(ver.ultima()).toMatchObject({ texto: D.ver, link: { titulo: 'Abrir em Vencimentos', url: expect.stringContaining(`/vencimentos?certidao=${idDa('federal')}`) } });
    const tela = montar({ aviso: caixa('receita'), sessao: true, naTela: true });
    await tela.tocar('nada');
    expect(tela.governo.caixas.olhada).toHaveBeenCalledTimes(1);
  });

  it('"Já olhei": pergunta o que tinha; "nada" e "o advogado abre" anotam com a hora; "eu abri" espera a data', async () => {
    const m = montar({ aviso: caixa('justica') });
    await m.tocar('olhei');
    expect(titulosDe(m.ultima())).toEqual(['Nada novo', 'Tinha e eu abri', 'O advogado abre']);
    expect(m.governo.caixas.olhada).not.toHaveBeenCalled();
    await m.tocar('nada');
    expect(m.governo.caixas.olhada).toHaveBeenLastCalledWith(expect.anything(), 'justica', { chave: expect.any(String), resultado: 'nada', quem: 'presidente' });
    expect(m.ultima().texto).toBe('Anotado: olhada hoje, 15:21, nada novo. O próximo lembrete é sexta, 01/01/2027, se ninguém olhar antes.');
    await m.tocar('outro');
    expect(m.governo.caixas.olhada).toHaveBeenLastCalledWith(expect.anything(), 'justica', expect.objectContaining({ resultado: 'outro_abre' }));
    expect(titulosDe(m.ultima())).toEqual(['Pedir ao advogado']);
    await m.tocar('abri');
    expect(m.governo.caixas.olhada).toHaveBeenCalledTimes(2);
    expect(m.propostas.gravarDaConversa.mock.calls[0].slice(3)).toEqual(['caixa_olhada', 'botao', expect.objectContaining({ espera: 'prazo', caixa: 'justica', colaboradorId: PAULO }), 60]);
    expect(m.ultima()).toMatchObject({ texto: expect.stringContaining('Só anoto depois disso'), botoes: [{ id: `prop:${PROPOSTA}:sim`, titulo: 'Sem prazo' }, { titulo: 'Agora não' }] });
    m.propostas.gravarDaConversa.mockResolvedValueOnce(null);
    await m.tocar('abri');
    expect(m.ultima().texto).toBe(T.emAndamento);
  });

  it('o mesmo toque duas vezes no dia leva a mesma chave: a tela não anota de novo', async () => {
    const m = montar({ aviso: caixa('receita') });
    await m.tocar('nada');
    await m.tocar('nada');
    await m.tocar('outro');
    const [a, b, c] = m.governo.caixas.olhada.mock.calls.map((x) => x[2].chave);
    expect([a === b, b === c]).toEqual([true, false]);
  });

  it('o caminho: o passo a passo e o site oficial no botão, sem entrar em nada', async () => {
    const m = montar({ aviso: { assunto: 'certidao', certidao: idDa('federal') } });
    await m.tocar('caminho');
    expect(m.ultima()).toMatchObject({ texto: expect.stringMatching(/^Como tirar a certidão federal:\n1\. [\s\S]+me mande por aqui\./), link: { titulo: 'Abrir o site oficial', url: expect.stringMatching(/^https:\/\//) } });
    const bc = montar({ aviso: caixa('banco_central') });
    await bc.tocar('caminho');
    expect(bc.ultima().texto).toMatch(/^Como pegar o relatório do Banco Central:\n1\. /);
  });

  it('a pergunta pronta: quem manda é a pessoa, e sem o número ela escolhe a conversa', async () => {
    const m = montar({ aviso: { assunto: 'certidao', certidao: idDa('federal') } });
    await m.tocar('contador');
    expect(m.ultima()).toMatchObject({ texto: 'Deixei a pergunta pronta para Rita Exemplo. Quem manda é você:\n\n"Oi, Rita. A certidão não saiu."', link: { titulo: 'Abrir no WhatsApp', url: expect.stringMatching(/^https:\/\/wa\.me\//) } });
    const j = montar({ aviso: caixa('justica') });
    await j.tocar('contador');
    expect(j.ultima().texto).toMatch(/^Deixei a pergunta pronta para o advogado\.[\s\S]+O WhatsApp não está no cadastro/);
  });

  it('o Diário: "É a minha" anota e não manda ao advogado; "Não é" pergunta por quê; a já respondida diz isso', async () => {
    const m = montar({ aviso: { assunto: 'publicacao', publicacao: uuid(6200) } });
    await m.tocar('minha');
    expect(m.governo.diario.daEmpresa).toHaveBeenCalledWith(expect.anything(), uuid(6200), { versao: 3, mandarAoAdvogado: false });
    expect(m.ultima().link.url).toMatch(/\/vencimentos\?parte=diario&abrir=/);
    await m.tocar('naoe');
    expect(m.governo.diario.naoE).not.toHaveBeenCalled();
    expect(m.ultima()).toMatchObject({ texto: 'Me diz por quê? Assim não pergunto de novo sobre este processo.', botoes: [{ titulo: 'Agora não' }] });
    const ja = montar({ aviso: { assunto: 'publicacao', publicacao: uuid(6299) } });
    await ja.tocar('minha');
    expect(ja.ultima().texto).toBe(D.jaResolvido);
  });

  it('a tarefa feita leva a versão de agora; a que já saiu da lista diz isso', async () => {
    const m = montar({ aviso: { assunto: 'tarefa', tarefa: uuid(6300) } });
    await m.tocar('feita');
    expect(m.governo.tarefas.marcar).toHaveBeenCalledWith(expect.anything(), uuid(6300), { versao: 2, feita: true });
    expect(m.ultima().texto).toBe(D.feita);
    const ja = montar({ aviso: { assunto: 'tarefa', tarefa: uuid(6399) } });
    await ja.tocar('feita');
    expect([ja.ultima().texto, ja.governo.tarefas.marcar.mock.calls]).toEqual([D.jaResolvido, []]);
  });

  it('"Agora não": este aviso fica calado para ela até o dia de voltar', async () => {
    const m = montar({ aviso: caixa('receita') });
    await m.tocar('depois');
    expect(m.consultas.at(-1)!.params.join(' ')).toContain('2026-12-25T');
    expect(m.preferencia.calar).toHaveBeenCalledWith(m.e, { escopo: 'caso', alvo: AVISO, motivo: 'agora_nao', ate: new Date('2026-12-25T12:00:00Z') });
    expect(m.preferencia.anotar).toHaveBeenCalledWith(m.e, expect.objectContaining({ sinal: 'adiou', onde: 'whatsapp' }));
  });

  it('a recusa da tela é a frase dela, com o lugar de resolver; o que falhou não some calado', async () => {
    const m = montar({ aviso: caixa('receita') });
    m.governo.caixas.perguntar.mockRejectedValueOnce(recusaDaTela('Falta o contador no cadastro.', 'SEM_CONTADOR', { onde: 'Configurações › Contador' }));
    await m.tocar('contador');
    expect(m.ultima().texto).toBe('Falta o contador no cadastro. Fica em Configurações › Contador.');
    m.governo.caixas.olhada.mockRejectedValueOnce(new ConflictException({ message: 'x', code: 'MUDOU' }));
    await m.tocar('nada');
    expect(m.ultima().texto).toBe(D.mudou);
    m.governo.caixas.olhada.mockRejectedValueOnce(new Error('conexão caiu'));
    await m.tocar('nada');
    expect(m.ultima().texto).toBe(D.falhou);
  });

  it('os da lista do Banco Central vão para o serviço dos papéis', async () => {
    const m = montar();
    await m.tocar('nossas', PROPOSTA);
    expect(m.papel.responderALista).toHaveBeenCalledWith('nossas', PROPOSTA, m.quem);
  });
});

describe('"Avisar o presidente"', () => {
  it('anota quem pediu, qual e a loja, uma vez por dia, e só promete o aviso que sai', async () => {
    const m = montar({ nivel: 'gerente', escopo: { nome: 'Gerson', presa: LOJA.id } as any });
    await m.tocar('avisar', idDa('fgts'));
    expect(m.ultima().texto).toBe(D.avisado);
    const [marca] = m.gravou();
    expect(marca.params).toContain(`pediu:${PAULO}:fgts:${HOJE}`);
    expect(JSON.parse(marca.params.find((p) => String(p).startsWith('{')) as string)).toEqual({ assunto: 'pediu', pessoa: PAULO, quem: 'Gerson', loja: 'Loja Norte', tipo: 'fgts', certidao: idDa('fgts') });
    expect(marca.sql).toContain('where not exists');
    (presidenteRecebe as jest.Mock).mockResolvedValue(false);
    await m.tocar('avisar', idDa('fgts'));
    expect([m.ultima().texto, m.gravou().length]).toEqual([D.naoRecebe, 1]);
  });

  it('sem dizer qual, vale a empresa; "Não precisa" só responde; a certidão de outra empresa não é nossa', async () => {
    const m = montar({ nivel: 'gerente' });
    await m.tocar('avisar', EMPRESA);
    expect(m.gravou()[0].params).toContain(`pediu:${PAULO}:uma:${HOJE}`);
    await m.tocar('naoprecisa', idDa('federal'));
    expect([m.ultima().texto, m.gravou().length]).toEqual([D.naoPrecisa, 1]);
    expect(await m.tocar('avisar', uuid(6999))).toBe(false);
  });
});
