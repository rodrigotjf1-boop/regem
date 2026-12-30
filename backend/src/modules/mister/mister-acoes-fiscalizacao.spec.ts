// O que o Mister grava quando o fiscal chega (QF4): quem pode, o que a mensagem com os botões mostra, o que a proposta guarda e o que se diz no fim. E as escolhas da área
// que não precisam do banco: de qual visita, de qual papel e do que se fala.
import type { VisitaNaTela } from '../fiscalizacao/visitas.service';
import type { LinhaDaLista } from '../fiscalizacao/casos-leitura.service';
import type { ItemSo } from '../fiscalizacao/pasta.itens';
import { DO_PRESIDENTE, ONDE_FICA } from '../fiscalizacao/fiscalizacao-na-conversa';
import {
  aDeAgora, anotarNela, comPasta, oDaMulta, passarALoja, perguntarSobre, qualFicouPronto, qualPapel, qualSeAbre, qualVisita, RECUSAS_NA_CONVERSA as R, soOrientouNaLoja, type PontoParaFazer, type Pronto,
} from '../fiscalizacao/fiscalizacao-pelo-mister.service';
import { ACOES, conferirAcao, sigaDaAcao } from './mister-acoes';
import {
  ACOES_DA_FISCALIZACAO, apresentacaoDaFiscalizacao, BOTOES_DA_FISCALIZACAO, cabeNaMensagem, comecouAFiscalizacao, DEFINICOES_DA_FISCALIZACAO, ehAcaoDaFiscalizacao, FALHOU_NA_FISCALIZACAO, fotoPedida,
  motivoDaRecusaDaFiscalizacao, NA_AUDITORIA_DA_FISCALIZACAO, oQueFicaDaFiscalizacao, perguntaDaFiscalizacao, preparada, recusadaNaFiscalizacao, sigaDaFiscalizacao, soDoPresidenteNaFiscalizacao,
  temAFiscalizacao, TEXTOS_DA_FISCALIZACAO_NO_MISTER as T, type AcaoDaFiscalizacao, type PropostaDaFiscalizacao,
} from './mister-acoes-fiscalizacao';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { FERRAMENTAS } from './mister-agente.regras';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { lerPassos } from './mister-plano';
import { textoDoDesfecho } from './mister-procedimentos';

const CENTRO = '00000000-0000-4000-8000-0000000000c1';
const HOJE = '2027-04-08';
/** Quem ele é, e o que ele perguntou. */
const DO_FISCAL = /Ana Prado|VS-118|câmara fria/;

const visita = (mudar: object = {}): VisitaNaTela =>
  ({ id: 'v1', lojaId: CENTRO, orgao: 'vigilancia', quem: 'O fiscal da Vigilância', loja: 'Loja Norte', saiu: null, fiscal: null, perguntas: [], ...mudar }) as unknown as VisitaNaTela;
const papel = (id: string, orgao: string, assunto: string, loja: string, mudar: Partial<LinhaDaLista> = {}): LinhaDaLista =>
  ({ id, orgao, que: 'Auto de infração', lojaId: CENTRO, loja, assunto, situacao: 'chegando', papel: 'papel', ...mudar }) as LinhaDaLista;
const PAPEIS = [papel('p1', 'Vigilância Sanitária', 'Carne sem etiqueta', 'Loja Norte'), papel('p2', 'Procon', 'Notas de bebida', 'Loja Centro')];
const semNota = (id: string, nome: string): ItemSo => ({ chave: `sem_nota:${id}`, nome, sub: 'Compra de 14/02', especie: 'contra', tom: 'crit', rotulo: 'Contra', abre: null });
const ponto = (id: string, texto: string, mudar: object = {}, caso: string | null = null, pedeFoto = false): PontoParaFazer =>
  ({ ponto: { id, texto, detalhe: '', rotulo: 'Falta', tom: 'warn', feito: false, semFoto: false, fotos: [], ...mudar }, lojaId: CENTRO, loja: 'Loja Norte', hoje: HOJE, caso, pedeFoto }) as PontoParaFazer;

const certo = <X extends object>(r: X): Exclude<X, { erro: string }> => {
  if ('erro' in r) throw new Error(String(r.erro));
  return r as Exclude<X, { erro: string }>;
};
const anotacao = (mudar: object = {}) => ({ nome: 'Ana Prado', matricula: 'VS-118', perguntou: 'quem mede a câmara fria no domingo', saiu: false, ...mudar });
const PROPOSTAS = (): [AcaoDaFiscalizacao, PropostaDaFiscalizacao][] => {
  const de = (acao: AcaoDaFiscalizacao, p: Pronto<unknown>): [AcaoDaFiscalizacao, PropostaDaFiscalizacao] => [acao, preparada(acao, p)];
  return [
    de('visita_do_fiscal_anotar', certo(anotarNela(visita(), anotacao()))),
    de('visita_do_fiscal_orientou', certo(soOrientouNaLoja(null, { orgao: 'prefeitura', pediu: ['tirar a mesa da calçada'], ate: '2027-05-08' }, { id: CENTRO, nome: 'Loja Centro', hoje: HOJE }))),
    de('papel_do_fiscal_tarefa', passarALoja(PAPEIS[0], { pediu: ['etiquetar as carnes'], ate: '2027-04-12' }, HOJE)),
    de('papel_do_fiscal_feito', certo(qualFicouPronto({ oQueFicouPronto: 'as carnes', foto: '2' }, [ponto('t1', 'Etiquetar as carnes')]))),
    de('papel_do_fiscal_pergunta', certo(perguntarSobre(PAPEIS[1], 'Dr. Reis', [semNota('n1', '2 garrafas de gin')], 'as de gin'))),
  ];
};

describe('quem pode, e com que confirmação', () => {
  const recusa = (e: object, a: AcaoDaFiscalizacao) => recusaPeloPerfil({ verValores: true, presa: null, permissoes: {}, ...e } as unknown as Parameters<typeof recusaPeloPerfil>[0], a);

  it('seis ações de um toque; mandar a pasta, liberar dado de cliente, protocolo, decisão e pagar não estão entre elas', () => {
    expect(ACOES_DA_FISCALIZACAO).toHaveLength(6);
    for (const a of ACOES_DA_FISCALIZACAO) {
      expect(ACOES[a]).toBe(DEFINICOES_DA_FISCALIZACAO[a]);
      expect([ACOES[a].id, ACOES[a].nivel, ehAcaoDaFiscalizacao(a), areaDoProcedimento(a)]).toEqual([a, 'botao', true, 'Licenças e vistorias']);
      expect(`${a} ${ACOES[a].nome}`).not.toMatch(/mandar|enviar|protocolo|decis|pagar|defesa|cliente|recurso/i);
    }
    // A visita acontece agora: a hora que fica é a do toque.
    expect(ACOES_DA_FISCALIZACAO.map((a) => ACOES[a].prazoMin)).toEqual([10, 10, 10, 60, 60, 60]);
    expect(ehAcaoDaFiscalizacao('mandar_ao_contador')).toBe(false);
  });

  it('o gerente abre, anota e dá como feito; passar tarefa e escrever na pasta são do presidente, e a recusa não diz se há multa', () => {
    for (const a of ACOES_DA_FISCALIZACAO) {
      expect(recusa({ nivel: 'presidente' }, a)).toBeNull();
      if (soDoPresidenteNaFiscalizacao(a)) expect(recusa({ nivel: 'gerente' }, a)).toEqual({ erro: T.soPresidente, motivo: expect.objectContaining({ motivo: 'perfil', quemPode: 'o presidente' }) });
      else expect(recusa({ nivel: 'gerente' }, a)).toBeNull();
      for (const nivel of ['supervisao', 'execucao']) expect(recusa({ nivel }, a)).toMatchObject({ erro: T.semAcesso });
    }
    expect(ACOES_DA_FISCALIZACAO.filter(soDoPresidenteNaFiscalizacao)).toEqual(['papel_do_fiscal_tarefa', 'papel_do_fiscal_pergunta']);
    expect(T.soPresidente).toContain(`"${DO_PRESIDENTE}"`);
    // Quem não vê a área ainda ouve o que importa com o fiscal na loja.
    expect(T.semAcesso).toMatch(/chamar o gerente ou o presidente agora/);
    expect(['presidente', 'gerente', 'supervisao', 'execucao', 'suporte'].map((nivel) => temAFiscalizacao({ nivel }))).toEqual([true, true, false, false, false]);
  });

  it('o que a IA mandou só entra na proposta depois de conferido; num plano, não entra; e não vira exemplo aprendido', () => {
    for (const a of ACOES_DA_FISCALIZACAO) {
      expect(conferirAcao(a, { doFiscal: { orgao: 'procon', nomeDoFiscal: 'Ana Prado' }, pessoal: { ditado: {} }, lojaId: CENTRO }, new Date('2027-04-08T13:20:00Z'))).toEqual({ parametros: { acao: a }, resumo: '' });
      expect(lerPassos([{ acao: 'aceitar_pedido', numero: '12' }, { acao: a }])).toEqual({ erro: `Passo 2: ${T.noPlano}` });
      expect(podeAprender(a)).toBe(false);
    }
  });

  it('a IA não tem campo para mandar a pasta, para o valor nem para a defesa; no plano, nem a visita existe', () => {
    const { doFiscal } = (FERRAMENTAS.find((f) => f.name === 'propor_acao')!.input_schema as unknown as { properties: Record<string, { properties: object }> }).properties;
    expect(Object.keys(doFiscal.properties)).toEqual(['orgao', 'nomeDoFiscal', 'matricula', 'perguntou', 'foiEmbora', 'pediu', 'ate', 'papel', 'oQueFicouPronto', 'foto', 'compra']);
    const passo = JSON.stringify(FERRAMENTAS.find((f) => f.name === 'propor_plano'));
    expect([...ACOES_DA_FISCALIZACAO, '"doFiscal"'].filter((a) => passo.includes(a))).toEqual([]);
  });
});

describe('a proposta', () => {
  it('a mensagem mostra o nome do fiscal e o que ele perguntou; à IA, à memória e ao resto da proposta vai o mesmo sem isso', () => {
    for (const [acao, p] of PROPOSTAS()) {
      expect(p.unidadeId).toBe(CENTRO);
      const { pessoal, ...resto } = p.parametros as { pessoal: { linhas: string[]; ditado: object }; titulo: string };
      expect(Object.keys(resto).sort()).toEqual(['acao', 'linhas', 'lojaId', 'titulo']);
      expect(p.resumo).toBe([`${resto.titulo}.`, ...pessoal.linhas].join('\n'));
      expect(cabeNaMensagem(acao, p.resumo)).toBe(true);
      expect([acao, DO_FISCAL.test(p.resumo), DO_FISCAL.test(JSON.stringify([p.paraAIa, resto]))]).toEqual([acao, acao === 'visita_do_fiscal_anotar', false]);
    }
  });

  it('a pergunta no fim diz por quanto tempo vale; a IA avisa dos botões e não diz que já fez', () => {
    const fim = (a: AcaoDaFiscalizacao) => perguntaDaFiscalizacao(a, 'Resumo.', ACOES[a].prazoMin);
    expect([fim('visita_do_fiscal_abrir'), fim('papel_do_fiscal_feito')]).toEqual(['Resumo.\n\nAbro a visita? A pergunta vale por 10 minutos.', 'Resumo.\n\nEstá pronto mesmo? A pergunta vale por 1 hora.']);
    for (const a of ACOES_DA_FISCALIZACAO) {
      const { autorizar, naoAgora } = BOTOES_DA_FISCALIZACAO[a];
      expect(sigaDaAcao(a)).toBe(sigaDaFiscalizacao(a));
      expect(sigaDaFiscalizacao(a)).toContain(`"${autorizar}" e "${naoAgora}"`);
      expect(sigaDaFiscalizacao(a)).toMatch(/não diga que (avisou|anotou|passou|escreveu)/i);
      // O botão do WhatsApp corta em 20 letras.
      for (const t of [autorizar, naoAgora]) expect(t.length).toBeLessThanOrEqual(20);
      expect(comecouAFiscalizacao(a)).toMatch(/agora…$/);
    }
    // Com o fiscal ao lado, o que fazer vem antes da pergunta.
    expect(sigaDaFiscalizacao('visita_do_fiscal_abrir')).toMatch(/^Se ainda não disse, comece pelo que fazer agora/);
    expect(sigaDaFiscalizacao('papel_do_fiscal_pergunta')).toMatch(/^Diga que não tira a compra da conta/);
  });

  it('o que não cabe na mensagem com botões não vira proposta: a pessoa autoriza o que leu inteiro', () => {
    const longa = passarALoja(PAPEIS[0], { pediu: Array.from({ length: 10 }, () => 'a'.repeat(150)), ate: '2027-04-12' }, HOJE);
    expect(cabeNaMensagem('papel_do_fiscal_tarefa', [`${longa.titulo}.`, ...longa.linhas].join('\n'))).toBe(false);
    expect(T.comprido).toMatch(/em menos palavras, ou em duas vezes\.$/);
  });

  it('em Mister › Para você: enquanto espera, o que a mensagem mostrou; depois, as linhas sem o nome dele', () => {
    for (const [procedimento, { parametros }] of PROPOSTAS()) {
      const pessoal = parametros.pessoal as { linhas: string[] };
      expect(apresentacaoDaFiscalizacao({ procedimento, parametros })).toEqual({ titulo: `${parametros.titulo}?`, itens: pessoal.linhas, detalhe: null, valor: null, botao: BOTOES_DA_FISCALIZACAO[procedimento].autorizar });
      const { pessoal: _, ...depois } = parametros;
      expect(apresentacaoDaFiscalizacao({ procedimento, parametros: depois })!.itens).toEqual(parametros.linhas);
    }
    expect(apresentacaoDaFiscalizacao({ procedimento: 'acidente_abrir', parametros: { titulo: 'x', linhas: [] } })).toBeNull();
    for (const parametros of [undefined, {}, { titulo: 'x' }, { titulo: 'x', linhas: 'y' }]) expect(apresentacaoDaFiscalizacao({ procedimento: 'visita_do_fiscal_abrir', parametros })).toBeNull();
  });
});

describe('o desfecho', () => {
  it('na proposta fica a primeira parte; a auditoria só diz onde está; o "Agora não" lembra o que ficou sem fazer', () => {
    expect(oQueFicaDaFiscalizacao(`Anotei com a hora.\n\nDiga a ele que vai confirmar.\n\nA visita: https://exemplo/v`)).toBe('Anotei com a hora.');
    expect(NA_AUDITORIA_DA_FISCALIZACAO).toBe(`O que mudou está em ${ONDE_FICA}.`);
    expect(recusadaNaFiscalizacao('visita_do_fiscal_abrir')).toMatch(/^Certo, não abri a visita, e o presidente não foi avisado por aqui\./);
    expect(recusadaNaFiscalizacao('papel_do_fiscal_pergunta')).toMatch(/A compra continua na conta, à vista\.$/);
  });
  it('depois de "Não deu:", a frase começa em minúscula; a recusa da tela vem inteira, e a falha manda conferir', () => {
    for (const t of [T.desligado, T.perdeuOAcesso, T.venceu]) expect(textoDoDesfecho(false, t, '10:00')).toMatch(/^Não deu: [a-záéíóú].*Nada foi gravado/);
    expect(textoDoDesfecho(false, FALHOU_NA_FISCALIZACAO, '10:00')).toContain(`Confira em ${ONDE_FICA} antes de pedir de novo.`);
    expect([motivoDaRecusaDaFiscalizacao({ message: R.acabou }), motivoDaRecusaDaFiscalizacao({})]).toEqual(['esta visita já acabou. Nada foi anotado.', 'o Regem recusou. Nada foi gravado.']);
  });
});

describe('de que se fala', () => {
  it('o papel: pelas palavras, pelo órgão ou o único; sem saber, ele diz os que há e pergunta', () => {
    expect([qualPapel(PAPEIS, 'o da carne', null), qualPapel(PAPEIS, '', 'procon'), qualPapel(PAPEIS, 'o da Loja Centro', null)]).toEqual([{ papel: PAPEIS[0] }, { papel: PAPEIS[1] }, { papel: PAPEIS[1] }]);
    expect(qualPapel(PAPEIS, 'o auto de infração', null)).toEqual({ erro: expect.stringMatching(/^Há mais de um papel assim: Vigilância Sanitária, Auto de infração, Loja Norte; Procon/) });
    expect(qualPapel(PAPEIS, 'o do bombeiro', null)).toEqual({ erro: expect.stringMatching(/^Não achei esse papel\. .* Os que há: /) });
    expect(qualPapel([], 'o do Procon', 'procon')).toEqual({ erro: R.semPapel });
    // Sem dizer qual: o único que ainda corre se abre; com dois, vale a lista.
    expect([qualSeAbre(PAPEIS, { papel: '', orgao: null }), qualSeAbre([PAPEIS[0], { ...PAPEIS[1], situacao: 'fim' }], { papel: '', orgao: null })]).toEqual([null, { papel: PAPEIS[0] }]);
    expect(comPasta([PAPEIS[0], { ...PAPEIS[1], situacao: 'fim' }, { ...PAPEIS[1], papel: 'na_caixa' } as LinhaDaLista])).toEqual([PAPEIS[0]]);
  });
  it('"prefiro pagar logo": o que tem multa esperando; dois assim, ele pergunta', () => {
    const [com, sem] = [{ titulo: 'Vigilância', sub: 'nº 1', antesDePagar: {} }, { titulo: 'Procon', sub: 'nº 2', antesDePagar: null }];
    expect([oDaMulta([com, sem]), oDaMulta([sem]), oDaMulta([])]).toEqual([{ c: com }, { c: sem }, { erro: R.semPapel }]);
    expect(oDaMulta([com, com])).toEqual({ erro: expect.stringMatching(/^Há mais de um papel: Vigilância, nº 1; Vigilância, nº 1\./) });
  });
  it('a visita aberta: a única, ou a do órgão dito; com duas, ele pergunta', () => {
    const [vigi, inmetro] = [visita(), visita({ id: 'v2', orgao: 'balanca', quem: 'O fiscal da balança' })];
    expect([aDeAgora([vigi], null), aDeAgora([vigi, inmetro], null), aDeAgora([vigi, inmetro], 'balanca'), aDeAgora([], 'procon')]).toEqual([
      { uma: vigi, qual: 'vigilancia' }, { uma: null, qual: null }, { uma: inmetro, qual: 'balanca' }, { uma: null, qual: 'procon' },
    ]);
    expect([qualVisita([], null), qualVisita([vigi, inmetro], 'balanca')]).toEqual([{ visita: null }, { visita: inmetro }]);
    expect(qualVisita([vigi, inmetro], null)).toEqual({ erro: expect.stringMatching(/^Há mais de uma visita aberta: O fiscal da Vigilância, na Loja Norte; O fiscal da balança/) });
  });
  it('anotar: só o que ainda não está lá, com o que a visita dizia antes', () => {
    const ja = visita({ fiscal: { nome: 'Ana Prado', matricula: null }, perguntas: [{ texto: 'quem mede a câmara fria no domingo' }] });
    expect(certo(anotarNela(ja, anotacao())).ditado).toEqual({ visita: 'v1', nome: null, matricula: 'VS-118', perguntou: null, saiu: false, antes: { nome: 'Ana Prado', matricula: null } });
    expect(anotarNela(ja, anotacao({ matricula: null }))).toEqual({ erro: expect.stringMatching(/^Isso já está anotado/) });
    expect(soOrientouNaLoja(null, { orgao: null, pediu: [], ate: null }, { id: CENTRO, nome: 'Loja Centro', hoje: HOJE })).toEqual({ erro: expect.any(String) });
  });
  it('o que ficou pronto: entre o que falta, ou o já feito que ainda não tem foto; a empresa que pede foto não aceita sem', () => {
    const [ralo, carne, feita] = [ponto('a', 'Trocar o ralo'), ponto('b', 'Etiquetar as carnes'), ponto('c', 'Pintar a parede', { feito: true, semFoto: true })];
    const diz = (oQueFicouPronto: string, foto = '') => qualFicouPronto({ oQueFicouPronto, foto }, [ralo, carne, feita]);
    expect([certo(diz('o ralo')).ditado, certo(diz('a parede', '3')).ditado]).toEqual([{ ponto: 'a', caso: null, dia: HOJE, foto: null }, { ponto: 'c', caso: null, dia: HOJE, foto: 3 }]);
    expect(fotoPedida(certo(diz('a parede', '3')))).toBe(3);
    // Sem a foto, o que já está feito não está na lista do que falta.
    expect(diz('a parede')).toEqual({ erro: expect.stringMatching(/^Não achei isso na lista\. O que falta: "Trocar o ralo"; "Etiquetar as carnes"\./) });
    expect(qualFicouPronto({ oQueFicouPronto: 'o ralo' }, [ponto('a', 'Trocar o ralo', {}, null, true)])).toEqual({ erro: R.pedeFoto });
    expect(qualFicouPronto({}, [{ ...feita, ponto: { ...feita.ponto, semFoto: false } }])).toEqual({ erro: R.nadaArrumar });
  });
  it('a compra sem nota vira pergunta: uma, ou todas; sem quem responda, ou sem compra, ele diz por quê', () => {
    const so = [semNota('n1', '2 garrafas de gin'), semNota('n2', '6 garrafas de vodca'), { ...semNota('x', 'A diferença do estoque'), chave: 'conta' }];
    const dito = (d: string) => perguntarSobre(PAPEIS[1], 'Dr. Reis', so, d);
    expect([certo(dito('as de gin')).ditado, certo(dito('todas')).ditado]).toEqual([{ caso: 'p2', quem: 'Dr. Reis', compras: ['n1'] }, { caso: 'p2', quem: 'Dr. Reis', compras: ['n1', 'n2'] }]);
    expect(dito('essas')).toEqual({ erro: expect.stringMatching(/2 garrafas de gin; 6 garrafas de vodca\. Pergunte qual/) });
    expect([perguntarSobre(PAPEIS[1], null, so, 'todas'), perguntarSobre(PAPEIS[1], 'Dr. Reis', so.slice(2), 'todas')]).toEqual([{ erro: R.aLojaResponde }, { erro: R.semCompra }]);
  });
});
