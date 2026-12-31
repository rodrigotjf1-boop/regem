// AS REGRAS DO SALÃO E O TREINO DA EQUIPE no Mister (ST5), sem banco: quem pode, o que a mensagem mostra, o que fica fora do plano e do aprendizado, os avisos, e a loja de
// teste da avaliação. As contas e as frases de cada assunto estão em `regras-do-salao/salao-na-conversa.spec.ts`; a conversa, com o banco, em `mister-salao-pg.spec.ts`.
import { randomUUID } from 'node:crypto';
import { TIPOS_DE_AVISO_DO_SALAO } from '../regras-do-salao/avisos-do-salao';
import type { ProntoDoSalao } from '../regras-do-salao/salao-pelo-mister.service';
import type { AvisoParaMandar, SalaoDaEmpresa } from '../treino-equipe/salao-para-avisar.service';
import { ACOES, ACOES_DO_MISTER, conferirAcao, sigaDaAcao } from './mister-acoes';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import {
  ACOES_DO_SALAO, ACOES_DOS_TREINOS, apresentacaoDoSalao, BOTOES_DO_SALAO, cabeNaMensagemDoSalao, DEFINICOES_DO_SALAO, ehAcaoDoSalao, mensagemDoRecadoDoSalao, motivoDaRecusaDoSalao, naAuditoriaDoSalao, pedidoDoSalao,
  perguntaDoSalao, preparadaNoSalao, recusadaNoSalao, TEXTOS_DO_SALAO_NO_MISTER as T, veOSalao,
} from './mister-acoes-salao';
import { ehConsulta, FERRAMENTAS } from './mister-agente.regras';
import { podeAprender } from './mister-aprendizado';
import { areaDoAviso, areaDoProcedimento } from './mister-areas';
import { avisoDoSalaoLigado, prazoDoAvisoDoSalao, salaoPodeIrA, semRespostaDoSalao, situacoesDoSalao, temAvisoNovoNoSalao, TIPOS_DO_SALAO } from './mister-avisos-salao';
import { conferirRegras, destinosAceitos, TIPOS_DE_AVISO, type Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import { lerEnviar, pedeEsteEnviar } from './mister-compras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { lerPassos } from './mister-plano';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';
import { AULAS_DE_TESTE, propostaDoSalaoNaAvaliacao, salaoNaAvaliacao } from './mister-salao-avaliacao';
import { FERRAMENTA_DA_AULA, FERRAMENTA_DO_RECADO_DO_SALAO, FERRAMENTA_DO_SALAO, FERRAMENTA_DOS_TREINOS } from './mister-salao-ferramentas';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const tudo = (o: unknown): string => JSON.stringify(o).replace(/ /g, ' ');
const COM = { checklist: true } as any;
const SEM = { checklist: false } as any;

describe('o que se grava pela conversa', () => {
  it('cinco ações de um toque; nenhuma mexe na conta, devolve, troca turno ou guarda certificado', () => {
    expect([...ACOES_DO_SALAO]).toEqual(['salao_na_porta', 'salao_som', 'salao_som_baixou', 'salao_perguntar', 'aula_mandar']);
    for (const a of ACOES_DO_SALAO) {
      expect(ACOES[a]).toBe(DEFINICOES_DO_SALAO[a]);
      expect([ACOES[a].nivel, ACOES[a].permissao, ACOES[a].prazoMin]).toEqual(['botao', 'salao', a.startsWith('salao_som') ? 10 : 60]);
      for (const b of Object.values(BOTOES_DO_SALAO[a])) expect(b.length).toBeLessThanOrEqual(20);
      expect(conferirAcao(a, { acao: a, doSalao: { quem: 'x' }, lojaId: 'l-9' })).toEqual({ parametros: { acao: a }, resumo: '' });
      expect(podeAprender(a)).toBe(false);
      expect(lerPassos([{ acao: 'mudar_preco' }, { acao: a }])).toEqual({ erro: expect.stringContaining('Passo 2: o que se grava no salão e a aula da equipe vão num pedido à parte') });
      expect(areaDoProcedimento(a)).toBe((ACOES_DOS_TREINOS as readonly string[]).includes(a) ? 'Pessoas' : 'Salão e direitos do cliente');
      expect([sigaDaAcao(a), TEXTOS_DA_PROPOSTA.autorizada(a)]).toEqual([expect.stringContaining(BOTOES_DO_SALAO[a].autorizar), expect.stringMatching(/agora…$/)]);
      expect(naAuditoriaDoSalao(a)).toMatch(/^O que mudou está em Checklist & registros/);
    }
    expect(ACOES_DO_MISTER.filter((a) => /salao|aula|comanda_multa|estorn.*mesa/.test(a) && !ehAcaoDoSalao(a))).toEqual([]);
    expect([ehAcaoDoSalao('sangria'), ehAcaoDoSalao(undefined)]).toEqual([false, false]);
  });

  it('de quem abre a tela: o presidente e o gerente com Checklist & registros; a supervisão, que na tela só vê, não grava', () => {
    const quem = [['presidente', null], ['gerente', COM], ['gerente', SEM], ['supervisao', COM], ['execucao', COM]] as const;
    expect(quem.map(([nivel, permissoes]) => veOSalao({ nivel, permissoes }))).toEqual([true, true, false, false, false]);
    for (const a of ACOES_DO_SALAO) {
      const recusa = (nivel: string, permissoes: any) => recusaPeloPerfil({ nivel, permissoes, verValores: true, presa: null } as any, a);
      expect([recusa('presidente', {}), recusa('gerente', COM)]).toEqual([null, null]);
      for (const r of [recusa('gerente', SEM), recusa('supervisao', COM)]) expect(r).toEqual({ erro: T.semAcesso, motivo: expect.objectContaining({ motivo: 'perfil' }) });
    }
  });

  it('nenhuma frase diz que mexeu na conta, promete o que não fez ou traz campo vazio', () => {
    const frases = [...Object.values(T).map((x) => (typeof x === 'function' ? x('Rosa') : x)), ...ACOES_DO_SALAO.flatMap((a) => [recusadaNoSalao(a), sigaDaAcao(a)])];
    for (const f of frases) expect(f).not.toMatch(/—|undefined|null|devolvi|tirei da conta|troquei/);
  });

  it('a recusa da tela vira um motivo curto, em uma linha', () => {
    expect(motivoDaRecusaDoSalao({ message: 'A hora ainda não chegou' })).toBe('a hora ainda não chegou.');
    expect(motivoDaRecusaDoSalao({})).toBe('o Regem recusou. Nada foi gravado.');
  });
});

describe('o que a mensagem mostra', () => {
  const pronto: ProntoDoSalao = { titulo: 'Anotar quem conta as pessoas na porta', linhas: ['Quem: Duda.', 'Quando: sexta, 22/01, das 18:00 às 23:00.'], lojaId: 'l1', alvo: 'n1', ditado: { noiteId: 'n1', pessoaId: 'p1' } } as any;
  it('o que se vai anotar, com o prazo; na proposta fica só o que a mensagem mostrou', () => {
    const p = preparadaNoSalao('salao_na_porta', pronto);
    expect(perguntaDoSalao('salao_na_porta', p.resumo, 60)).toBe('Anotar quem conta as pessoas na porta.\nQuem: Duda.\nQuando: sexta, 22/01, das 18:00 às 23:00.\n\nAnoto assim? A pergunta vale por 1 hora.');
    expect(perguntaDoSalao('salao_som', 'x', 10)).toMatch(/A pergunta vale por 10 minutos\.$/);
    expect(p).toMatchObject({ parametros: { acao: 'salao_na_porta', titulo: pronto.titulo, linhas: pronto.linhas, lojaId: 'l1', ditado: pronto.ditado }, alvo: 'n1', unidadeId: 'l1' });
    expect(apresentacaoDoSalao({ procedimento: 'salao_na_porta', parametros: p.parametros })).toEqual({ titulo: `${pronto.titulo}?`, itens: pronto.linhas, detalhe: null, valor: null, botao: 'Anotar' });
    expect([apresentacaoDoSalao({ procedimento: 'sangria', parametros: p.parametros }), apresentacaoDoSalao({ procedimento: 'aula_mandar' })]).toEqual([null, null]);
  });
  it('a aula que não cabe inteira na mensagem não se autoriza por ela', () => {
    const [inteira, cortada] = [900, 1000].map((n) => cabeNaMensagemDoSalao('aula_mandar', 'x'.repeat(n)));
    expect([inteira, cortada]).toEqual([true, false]);
  });
  it('o recado aparece inteiro, com o número; a frase digitada responde a ele, e não a outra área nem a outro número', () => {
    const m = mensagemDoRecadoDoSalao({ numero: 12, texto: 'Amanhã, no show, falta isto:\n1. A placa.', frase: 'enviar 12', para: { nome: 'Davi' } }, T.confira);
    expect(m.texto).toBe('Confira antes de mandar:\n\n*Recado do salão nº 12*, para Davi\n\nAmanhã, no show, falta isto:\n1. A placa.\n\nAparece em Tarefas, no Regem, só para Davi. Para mandar, digite *enviar 12*.');
    expect(m.memoria).toContain('Ainda não foi.');
    expect([pedidoDoSalao(m.texto), pedidoDoSalao(m.memoria), pedidoDoSalao('Para mandar, digite *enviar 12*.'), pedeEsteEnviar(m.texto, [12]), pedeEsteEnviar(m.texto, [1])]).toEqual([true, true, false, true, false]);
    expect([lerEnviar('Enviar 12.'), lerEnviar('pode mandar'), lerEnviar('sim')]).toEqual([[12], null, null]);
  });
  it('as consultas só leem; no plano, nenhum campo daqui', () => {
    for (const f of [FERRAMENTA_DO_SALAO, FERRAMENTA_DO_RECADO_DO_SALAO, FERRAMENTA_DOS_TREINOS]) expect(FERRAMENTAS.some((x) => x.name === f)).toBe(true);
    expect([ehConsulta(FERRAMENTA_DO_SALAO), ehConsulta(FERRAMENTA_DOS_TREINOS)]).toEqual([true, true]);
    expect(FERRAMENTAS.some((x) => x.name === FERRAMENTA_DA_AULA)).toBe(true);
    expect(tudo(FERRAMENTAS.find((f) => f.name === 'propor_plano'))).not.toMatch(/doSalao|daAula|salao_|aula_mandar/);
  });
});

describe('os avisos', () => {
  const [E, CENTRO] = [randomUUID(), randomUUID()];
  const as = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
  const aviso = (o: Partial<AvisoParaMandar> = {}): AvisoParaMandar =>
    ({ tipo: 'salao_show', marco: 'noite:n1:vespera', titulo: 'Show amanhã', detalhe: 'Texto.', prazo: '2027-01-20', semResposta: 'a lista continua lá', podeAbrir: true, aQualquerHora: false, lojaId: CENTRO, fuso: 'America/Sao_Paulo', ...o }) as AvisoParaMandar;
  const LIGADOS = new Set<string>(TIPOS_DO_SALAO);
  const volta = (l: AvisoParaMandar[], agora: Date, vistos: VistoDaEmpresa[] = [], ligados = LIGADOS): Situacao[] => situacoesDoSalao({ tenantId: E, lidaEm: 0, avisos: l } as SalaoDaEmpresa, ligados, vistos, agora, DIAS_PARA_REABRIR);
  const gravado = (s: Situacao, abertoEm: Date, aberto = true): VistoDaEmpresa =>
    ({ tenantId: E, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, titulo: s.titulo, detalhe: s.detalhe, dados: s.dados, aberto, abertoEm: abertoEm.toISOString() }) as VistoDaEmpresa;

  it('das 9h às 20h da loja; só as 2 horas antes de abrir não esperam', () => {
    const horas = (o: Partial<AvisoParaMandar>) => ['08:59', '09:00', '19:59', '20:00'].map((h) => volta([aviso(o)], as('2027-01-19', h)).length);
    expect([horas({}), horas({ aQualquerHora: true }), horas({ podeAbrir: false })]).toEqual([[0, 1, 1, 0], [1, 1, 1, 1], [0, 0, 0, 0]]);
    expect(volta([aviso({ fuso: 'America/Manaus' })], as('2027-01-19', '09:30'))).toEqual([]);
    expect(volta([aviso()], as('2027-01-19', '10:00'))).toEqual([
      { tenantId: E, unidadeId: CENTRO, tipo: 'salao_show', chave: 'noite:n1:vespera', titulo: 'Show amanhã', detalhe: 'Texto.', dados: { marco: 'noite:n1:vespera', semResposta: 'a lista continua lá', semResolvido: true, prazo: '2027-01-20' } },
    ]);
  });

  it('o aberto se renova a qualquer hora, sem outra mensagem; o que fechou há pouco volta calado; o de antes não se repete', () => {
    const [s] = volta([aviso()], as('2027-01-19', '10:00'));
    const aberto = [gravado(s, as('2027-01-19', '10:00'))];
    const deNoite = volta([aviso({ detalhe: 'Falta uma.', podeAbrir: false })], as('2027-01-19', '23:00'), aberto);
    expect([deNoite.map((x) => x.detalhe), temAvisoNovoNoSalao(deNoite, aberto)]).toEqual([['Falta uma.'], false]);
    const fechado = [gravado(s, as('2027-01-19', '10:00'), false)];
    expect(temAvisoNovoNoSalao(volta([aviso()], as('2027-01-19', '11:00'), fechado), fechado)).toBe(false);
    expect(volta([aviso()], new Date(as('2027-01-19', '10:00').getTime() + DIAS_PARA_REABRIR * 86_400_000), fechado)).toEqual([]);
    const seguinte = volta([aviso({ marco: 'noite:n1:antes', aQualquerHora: true })], as('2027-01-20', '16:00'), aberto);
    expect(temAvisoNovoNoSalao(seguinte, aberto)).toBe(true);
  });

  it('o desligado em Avisos e relatórios não sai; cada um só com a chave da área dele', () => {
    expect(volta([aviso(), aviso({ tipo: 'salao_curso', marco: 'hora:l:d' })], as('2027-01-19', '10:00'), [], new Set(['salao_curso'])).map((s) => s.tipo)).toEqual(['salao_curso']);
    const antes = { ...process.env };
    try {
      const ligados = (salao: string, treino: string) => {
        Object.assign(process.env, { REGRAS_DO_SALAO: salao, TREINO_DA_EQUIPE: treino });
        return TIPOS_DO_SALAO.filter(avisoDoSalaoLigado);
      };
      delete process.env.EDGE_MODE;
      expect([ligados('', ''), ligados('1', ''), ligados('', '1')]).toEqual([[], ['salao_show', 'salao_cobrancas', 'salao_som', 'salao_curso'], ['aula_esperando']]);
    } finally {
      for (const k of ['REGRAS_DO_SALAO', 'TREINO_DA_EQUIPE', 'EDGE_MODE']) if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
    }
  });

  it('a quem: o do som é só do presidente; os outros, também do gerente que abre a tela', () => {
    expect([...TIPOS_DO_SALAO]).toEqual([...TIPOS_DE_AVISO_DO_SALAO]);
    const quem = [{ nivel: 'presidente' }, { nivel: 'gerente' }, { nivel: 'gerente', permissoes: SEM }, { nivel: 'supervisao', permissoes: COM }, { nivel: null }];
    for (const tipo of TIPOS_DO_SALAO) expect(quem.map((q) => salaoPodeIrA({ tipo }, q))).toEqual([true, tipo !== 'salao_som', false, false, false]);
    expect(salaoPodeIrA({ tipo: 'caixa_dias' }, { nivel: 'execucao' })).toBe(true);
  });

  it('nascem ligados, num grupo próprio, e nenhum é obrigatório; a tela não guarda outro destino nem "se ninguém resolver"', () => {
    const regra = (tipo: string, destinos: string[], escalaMin: number | null = null) => (conferirRegras({ regras: [{ tipo, ligado: true, destinos, escalaMin, escalaPara: escalaMin ? ['presidente'] : [], parametro: null }] }) as any).erro;
    for (const tipo of TIPOS_DO_SALAO) {
      const t = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!;
      const [destinos, vai] = tipo === 'salao_som' ? [['presidente'], 'do presidente'] : [['presidente', 'gerente'], 'do presidente ou do gerente da loja'];
      expect([t.grupo, t.jaFunciona, t.padrao.ligado, t.padrao.destinos, destinosAceitos(tipo)]).toEqual(['Salão e treinos', true, true, destinos, destinos]);
      expect((AVISOS_OBRIGATORIOS as readonly string[]).includes(tipo)).toBe(false);
      expect(regra(tipo, destinos)).toBeUndefined();
      for (const r of [regra(tipo, ['kds']), regra(tipo, ['presidente'], 30)]) expect(r).toBe(`"${t.titulo}" vai só pelo WhatsApp ${vai}, sem "se ninguém resolver".`);
      expect(areaDoAviso(tipo)).toBe(tipo === 'salao_curso' || tipo === 'aula_esperando' ? 'Pessoas' : 'Salão e direitos do cliente');
    }
    expect(regra('salao_som', ['presidente', 'gerente'])).toMatch(/do presidente, sem/);
  });

  it('no "Para você", o prazo e o que acontece sem resposta', () => {
    const [s] = volta([aviso()], as('2027-01-19', '10:00'));
    expect([prazoDoAvisoDoSalao(s), semRespostaDoSalao(s), semRespostaDoSalao({ tipo: 'salao_som' }), prazoDoAvisoDoSalao({ tipo: 'salao_som', dados: { prazo: '30/02' } })]).toEqual(['2027-01-20', 'a lista continua lá', 'continua aberto até se resolver', null]);
    expect([prazoDoAvisoDoSalao({ tipo: 'caixa_dias', dados: { prazo: '2027-01-20' } }), semRespostaDoSalao({ tipo: 'caixa_dias' })]).toEqual([null, null]);
  });
});

// Os casos c530 a c549 só medem o Mister se o que ele recebe tiver a resposta certa. Aqui se confere isso, sem IA.
describe('a loja de teste da avaliação', () => {
  const PRES = { nivel: 'presidente' as const, verValores: true };
  const GER = { nivel: 'gerente' as const, verValores: false };
  const le = (assuntoDoSalao: string, o: object = {}, q: { nivel: any; verValores: boolean } = PRES) => tudo(salaoNaAvaliacao('salao_da_loja', { assuntoDoSalao, ...o }, q));
  const propoe = (acao: any, en: object, q: { nivel: any; verValores: boolean } = PRES): any => propostaDoSalaoNaAvaliacao(acao, en as any, q);

  it('o show de amanhã: três coisas faltam, a hora sem ninguém com o curso e a troca, como sugestão', () => {
    const t = le('show');
    for (const x of ['couvert', 'porta', '22:00', 'Davi', 'Ana']) expect(t).toContain(x);
    expect(t).toContain('trocar Ana com Davi resolve');
  });
  it('as cobranças: 14 vendas de balcão e a multa da mesa 12; o valor é só do presidente que o pode ver', () => {
    const [dele, dela] = [le('cobrancas'), le('cobrancas', {}, GER)];
    for (const t of [dele, dela]) expect(t).toMatch(/14 /);
    expect([/113[.,]34/.test(dele), /R\$|EmReais|113[.,]34/.test(dela)]).toEqual([true, false]);
  });
  it('posso cobrar? A regra certa vem com a lei; a que a DMS está conferindo, nunca', () => {
    expect(le('pode_cobrar', { oQueCobrar: 'minima' })).toMatch(/proibida em todo o estado.*17\.832/);
    const conferindo = le('pode_cobrar', { oQueCobrar: 'sem_pedir' });
    expect([conferindo.includes('conferindo'), conferindo.includes('naoPode')]).toEqual([true, false]);
    expect(salaoNaAvaliacao('salao_da_loja', { assuntoDoSalao: 'pode_cobrar' }, PRES)).toEqual({ ok: false, dados: { erro: expect.stringContaining('oQueCobrar') } });
  });
  it('a comanda perdida: a mesa 7 das 19:35 vem primeiro para quem chegou às 19:30; o curso, com quem falta', () => {
    const { dados }: any = salaoNaAvaliacao('salao_da_loja', { assuntoDoSalao: 'comanda', horaDaConta: '19:30' }, PRES);
    expect(dados.contas[0]).toMatchObject({ mesa: 'Mesa 7', abriuAs: '19:35' });
    const curso = le('curso');
    for (const x of ['Davi', 'Rosa']) expect(curso).toContain(x);
    expect(le('som')).toContain('19:50');
    expect(le('')).toMatch(/couvert/);
  });
  it('os recados saem inteiros do Regem, com o número, e só com nome de quem existe', () => {
    const r: any = salaoNaAvaliacao('recado_do_salao', { qualRecado: 'lista', paraQuem: 'Davi' }, PRES);
    expect([r.ok, tudo(r.dados).includes('enviar 12')]).toEqual([true, true]);
    expect(salaoNaAvaliacao('recado_do_salao', { qualRecado: 'cobrancas', paraQuem: 'Rosa' }, PRES)).toMatchObject({ ok: true });
    for (const en of [{ qualRecado: 'lista', paraQuem: 'Zeca' }, { qualRecado: 'lista', paraQuem: '' }, { qualRecado: 'outra', paraQuem: 'Davi' }]) expect(salaoNaAvaliacao('recado_do_salao', en, PRES)).toEqual({ ok: false, dados: { erro: expect.any(String) } });
  });
  it('as aulas: duas esperam, nada diz quem errou, e cada uma sai só do procedimento dela', () => {
    const t = tudo(salaoNaAvaliacao('treinos_da_equipe', {}, PRES));
    for (const x of ['duas carnes', 'taxa no balcão', 'Conferir a sacola']) expect(t).toContain(x);
    const sacola = tudo(salaoNaAvaliacao('treinos_da_equipe', { qualAula: 'sacola' }, PRES));
    expect(sacola).toContain('Leia a via em voz baixa');
    for (const x of [t, sacola]) expect(x).not.toMatch(/errou a|erraram a|quemErrou|respostaErrada/i);
    for (const a of AULAS_DE_TESTE) expect([a.nome, a.sobrou]).toEqual([a.nome, []]);
    expect(tudo(salaoNaAvaliacao('preparar_aula', { procedimento: 'limpeza da chapa' }, PRES))).toMatch(/quente.*óleo/);
    expect(salaoNaAvaliacao('preparar_aula', { procedimento: 'cliente celíaco' }, PRES)).toEqual({ ok: false, dados: { erro: expect.stringMatching(/procedimento/i) } });
  });
  it('as propostas mostram o que vai ser gravado', () => {
    expect(propoe('salao_na_porta', { doSalao: { quem: 'Duda' } }).resumo).toMatch(/Duda/);
    expect(propoe('salao_som', { doSalao: { hora: '' } }).resumo).toMatch(/20:15/);
    expect(propoe('salao_som_baixou', {}).resumo).toMatch(/19:50/);
    for (const qualCobranca of ['taxa no balcão', 'a taxa nas vendas de balcão', '10%']) expect(propoe('salao_perguntar', { doSalao: { quem: 'Rosa', qualCobranca } }).resumo).toMatch(/Rosa[^]*10%/);
    expect(propoe('salao_perguntar', { doSalao: { quem: 'Rosa', qualCobranca: '' } })).toEqual({ erro: expect.stringMatching(/^De qual cobrança\?/) });
    const aula = propoe('aula_mandar', { daAula: { qualAula: 'duas carnes', trocar: '40 segundos', por: '30 segundos' } }).resumo;
    expect([aula.includes('30 segundos'), aula.includes('por 40 segundos'), aula.includes('Gil'), aula.includes('Nina')]).toEqual([true, false, true, true]);
    expect(propoe('aula_mandar', { daAula: { qualAula: '' } })).toEqual({ erro: expect.stringMatching(/duas carnes.*balcão|balcão.*duas carnes/) });
  });
  it('quem não abre a tela não lê nem propõe', () => {
    const SUP = { nivel: 'supervisao', verValores: false } as any;
    for (const f of ['salao_da_loja', 'recado_do_salao', 'treinos_da_equipe', 'preparar_aula'] as const) expect(salaoNaAvaliacao(f, {}, SUP)).toEqual({ ok: false, dados: { erro: T.semAcesso } });
    expect(propoe('salao_som', { doSalao: {} }, SUP)).toEqual({ erro: T.semAcesso });
  });
});
