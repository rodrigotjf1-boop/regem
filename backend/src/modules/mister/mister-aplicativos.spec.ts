// As lojas nos aplicativos no Mister (fase AP5), só as regras: quem pede o quê, o que cada mensagem mostra, o que se diz depois e o que a loja de teste da avaliação
// responde. Os avisos estão em `mister-avisos-aplicativos.spec.ts`, e a conversa inteira, com o banco, em `mister-aplicativos-pg.spec.ts`.
import { ACOES, conferirAcao, sigaDaAcao, TEXTOS_DAS_ACOES } from './mister-acoes';
import {
  ACOES_DOS_APLICATIVOS, apresentacaoDosAplicativos, BOTOES_DOS_APLICATIVOS, comecouNosAplicativos, conferirAplicativos, DEFINICOES_DOS_APLICATIVOS, ehAcaoDosAplicativos, falhouNosAplicativos,
  lerPerguntaDosAplicativos, motivoDaRecusaDosAplicativos, ondeConferirOsAplicativos, perguntaDosAplicativos, podeNosAplicativos, recusadaNosAplicativos, sigaDosAplicativos,
  TEXTOS_DOS_APLICATIVOS_NO_MISTER as T, type AcaoDosAplicativos, type PropostaDosAplicativos,
} from './mister-acoes-aplicativos';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import { FERRAMENTAS, ferramentasDaConversa, instrucoesDaConversa } from './mister-agente.regras';
import { aplicativosNaAvaliacao, propostaDosAplicativosNaAvaliacao } from './mister-aplicativos-avaliacao';
import { CAMPOS_DOS_APLICATIVOS, definicaoDosAplicativos, FERRAMENTA_DOS_APLICATIVOS, REGRA_DOS_APLICATIVOS } from './mister-aplicativos-ferramentas';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { lerPassos } from './mister-plano';
import { textoDoDesfecho } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

const [PRES, GERENTE] = [{ nivel: 'presidente' as const }, { nivel: 'gerente' as const }];
const TRACO = /[—–]/;
const real = (v: unknown): string => JSON.stringify(v).replace(/\u00a0/g, ' ');
const propor = (acao: AcaoDosAplicativos, en: Record<string, unknown>, q: { nivel: 'presidente' | 'gerente' } = PRES): PropostaDosAplicativos | { erro: string } => {
  const c = conferirAplicativos(acao, en);
  return 'erro' in c ? c : propostaDosAplicativosNaAvaliacao(c.parametros, q);
};
const arrumar = (oQue: string, item: string, aplicativo = '', q: { nivel: 'presidente' | 'gerente' } = PRES) => propor('aplicativo_arrumar', { noAplicativo: { oQue, item, aplicativo } }, q);
const anotar = (oQue: string, pedido: string, mais: object = {}) => propor('cancelamento_anotar', { cancelamentoContestado: { oQue, pedido, ...mais } });
const acertar = (item: string, q: { nivel: 'presidente' | 'gerente' } = PRES) => propor('aplicativo_acertar', { noAplicativo: { item } }, q);
const linhasDe = (r: PropostaDosAplicativos | { erro: string }): string[] => ('erro' in r ? [`erro: ${r.erro}`] : r.resumo.replace(/\u00a0/g, ' ').split('\n'));

describe('quem pede, e com que confirmação', () => {
  it('arrumar e anotar, o toque; preço e foto, o PIN; contestar, entrar no Portal e escolher a bebida não existem', () => {
    expect(ACOES_DOS_APLICATIVOS.map((a) => [a, ACOES[a].nivel, ACOES[a].prazoMin])).toEqual([['aplicativo_arrumar', 'botao', 10], ['aplicativo_acertar', 'pin', 15], ['cancelamento_anotar', 'botao', 10]]);
    for (const a of ACOES_DOS_APLICATIVOS) {
      expect([ACOES[a] === (DEFINICOES_DOS_APLICATIVOS[a] as unknown), ehAcaoDosAplicativos(a), podeAprender(a), areaDoProcedimento(a)]).toEqual([true, true, false, 'Delivery e aplicativos']);
      expect(JSON.stringify(lerPassos([{ acao: a }, { acao: a }] as any))).toContain('vão num pedido à parte');
    }
    expect(Object.keys(ACOES).filter((a) => /contestar|portal|bebida|alcool/.test(a))).toEqual([]);
  });

  it('a régua é a da tela de cada assunto', () => {
    const pode = (nivel: string, permissoes?: any) => ACOES_DOS_APLICATIVOS.filter((a) => podeNosAplicativos({ nivel, permissoes }, a));
    expect(pode('presidente')).toEqual([...ACOES_DOS_APLICATIVOS]);
    expect(pode('gerente')).toEqual(['aplicativo_arrumar', 'cancelamento_anotar']);
    expect([pode('gerente', { loja: false, pedidos: true }), pode('gerente', { loja: true, pedidos: false })]).toEqual([['cancelamento_anotar'], ['aplicativo_arrumar']]);
    expect([pode('supervisao'), pode('execucao')]).toEqual([[], []]);
  });

  it('ao gerente, preço e foto voltam com quem decide e com o lugar de pedir', () => {
    const r = JSON.stringify(recusaPeloPerfil({ nivel: 'gerente', permissoes: { loja: true }, verValores: true } as any, 'aplicativo_acertar'));
    expect(r).toContain('são só com o presidente');
    expect(r).toContain('Delivery › Gestão do catálogo › Arrumar nos aplicativos');
    // Presidente sem ver valores: a sessão espera o PIN, e nada disto sai antes.
    expect(JSON.stringify(recusaPeloPerfil({ nivel: 'presidente', permissoes: null, verValores: false } as any, 'aplicativo_arrumar'))).toContain('espera o PIN');
  });
});

describe('o que a IA preencheu', () => {
  it('o vazio é "não disse", e o que falta volta com a pergunta certa', () => {
    expect(conferirAplicativos('aplicativo_arrumar', { noAplicativo: { oQue: 'arrumar', item: ' a loja ', aplicativo: '' } })).toEqual({
      parametros: { acao: 'aplicativo_arrumar', pedido: { faz: 'arrumar', oQue: 'arrumar', item: 'a loja', aplicativo: null } }, resumo: '',
    });
    expect(conferirAplicativos('cancelamento_anotar', { cancelamentoContestado: { oQue: 'contestei', pedido: '4755', dia: '', protocolo: '', motivo: '' } })).toMatchObject({
      parametros: { pedido: { faz: 'anotar', oQue: 'contestei', pedido: '4755', dia: null, protocolo: null, motivo: null } },
    });
    const erro = (acao: AcaoDosAplicativos, en: Record<string, unknown>): string => (conferirAplicativos(acao, en) as { erro: string }).erro;
    expect([erro('aplicativo_arrumar', {}), erro('aplicativo_arrumar', { noAplicativo: { oQue: 'arrumar' } }), erro('aplicativo_acertar', {}), erro('cancelamento_anotar', {}), erro('cancelamento_anotar', { cancelamentoContestado: { oQue: 'contestei', pedido: 'o de ontem' } })]).toEqual([
      expect.stringContaining('Falta dizer o que fazer'), expect.stringContaining('Falta dizer o quê'), expect.stringContaining('Falta o produto'), expect.stringContaining('Falta dizer o que aconteceu'),
      expect.stringContaining('Falta o número do pedido'),
    ]);
  });

  it('o preço não tem campo: o que vier a mais some antes de a proposta existir', () => {
    const c = conferirAcao('aplicativo_acertar', { noAplicativo: { item: 'X-Bacon', aplicativo: 'iFood', preco: 10, para: 990 } } as any);
    expect(JSON.stringify(c)).not.toMatch(/990|"preco"/);
    for (const x of Object.values(CAMPOS_DOS_APLICATIVOS)) expect([x.additionalProperties, Object.keys(x.properties).some((k) => /preco|valor|telefone|cliente|endereco/i.test(k))]).toEqual([false, false]);
  });

  it('o assunto da consulta é um dos três', () => {
    expect(lerPerguntaDosAplicativos({ assuntoDosAplicativos: 'cancelamentos', pedidoCancelado: ' 4755 ', aplicativo: '' })).toEqual({ assunto: 'cancelamentos', pedido: '4755', aplicativo: null });
    // O número só vale com cancelamentos.
    expect(lerPerguntaDosAplicativos({ assuntoDosAplicativos: 'arrumar', pedidoCancelado: '4755' })).toMatchObject({ pedido: '' });
    expect(lerPerguntaDosAplicativos({})).toEqual({ erro: expect.stringContaining('arrumar, cancelamentos, bebida') });
  });
});

describe('o que a mensagem mostra é o que se autoriza', () => {
  const PROPOSTAS = (): [AcaoDosAplicativos, PropostaDosAplicativos][] => [
    ['aplicativo_arrumar', arrumar('arrumar', 'a loja', '99') as PropostaDosAplicativos], ['aplicativo_acertar', acertar('X-Bacon') as PropostaDosAplicativos], ['cancelamento_anotar', anotar('contestei', '4755') as PropostaDosAplicativos],
  ];

  it('cada proposta cabe numa mensagem, com os botões curtos, e guarda o que ela mostrou', () => {
    for (const [acao, p] of PROPOSTAS()) {
      const { nivel, prazoMin } = DEFINICOES_DOS_APLICATIVOS[acao];
      const mensagem = nivel === 'pin' ? TEXTOS_DAS_ACOES.linkDaAcao(p.resumo, '23:59') : perguntaDosAplicativos(acao, p.resumo, prazoMin);
      expect([acao, mensagem.length <= 1000, TRACO.test(mensagem)]).toEqual([acao, true, false]);
      for (const r of Object.values(BOTOES_DOS_APLICATIVOS[acao])) expect(r.length).toBeLessThanOrEqual(20);
      const { titulo, linhas } = p.parametros;
      expect(p.resumo).toBe([`${titulo}.`, ...linhas].join('\n'));
      expect(apresentacaoDosAplicativos({ procedimento: acao, parametros: p.parametros })).toEqual({ titulo: `${titulo}?`, itens: linhas, detalhe: null, valor: null, botao: BOTOES_DOS_APLICATIVOS[acao].autorizar });
    }
    expect([apresentacaoDosAplicativos({ procedimento: 'aplicativo_arrumar', parametros: {} }), apresentacaoDosAplicativos({ procedimento: 'fechar_caixa', parametros: { titulo: 'x', linhas: [] } })]).toEqual([null, null]);
  });

  it('o preço diz de quanto para quanto, e guarda os dois; o pedido diz o dia e até quando ele responde', () => {
    expect(linhasDe(acertar('X-Bacon'))).toEqual(['Acertar o preço de X-Bacon no iFood.', 'Na Loja Centro.', 'Hoje o cliente vê R$ 34,95.', 'Vai ver R$ 32,95, o preço do cadastro.']);
    expect((acertar('X-Bacon') as PropostaDosAplicativos).parametros.ditado).toMatchObject({ faz: 'preco', de: 3495, para: 3295 });
    expect(linhasDe(anotar('contestei', '4755'))).toEqual(['Anotar que você contestou o pedido 4755 hoje.', expect.stringContaining('16/11')]);
  });

  it('o que não cabe volta com o caminho certo', () => {
    expect(linhasDe(arrumar('arrumar', 'X-Bacon'))[0]).toContain('Proponha aplicativo_acertar');
    expect(linhasDe(arrumar('hoje_nao_abre', 'Pudim da casa'))[0]).toContain('proponha movimentar_estoque');
    expect(linhasDe(arrumar('arrumar', 'feriado da Consciência Negra'))[0]).toContain('quem entra é a pessoa');
    expect(linhasDe(anotar('aceitou', '4755'))[0]).toContain('não dá para anotar assim');
    expect(linhasDe(anotar('contestei', '9999'))[0]).toContain('Não achei o pedido 9999');
    expect(linhasDe(arrumar('de_proposito', 'X-Bacon', '', GERENTE))[0]).toContain('são com o presidente');
  });

  it('o nome do produto é texto de cadastro: não vira ordem nem endereço', () => {
    const [, p] = PROPOSTAS()[0];
    expect(p.unidadeId).toBe('00000000-0000-4000-8000-0000000000c1');
    expect(real(PROPOSTAS().map(([, x]) => x.resumo))).not.toMatch(/https?:|undefined|null/);
  });
});

describe('o que se diz depois', () => {
  it('a recusa vem com o motivo da tela, e o que mudou manda pedir de novo', () => {
    expect(motivoDaRecusaDosAplicativos({ code: 'MUDOU', message: 'x' })).toBe(T.mudou);
    expect(motivoDaRecusaDosAplicativos({ message: 'O iFood recusou: loja fora do horário.' })).toBe('o iFood recusou: loja fora do horário.');
    expect(motivoDaRecusaDosAplicativos({ message: 'Pudim da casa já está pausado.' })).toBe('Pudim da casa já está pausado.');
    expect(motivoDaRecusaDosAplicativos({})).toBe('o Regem recusou. Nada foi feito.');
    expect(textoDoDesfecho(false, motivoDaRecusaDosAplicativos({ code: 'MUDOU' }), '10:05')).toBe('Não deu: alguma coisa mudou depois que eu mostrei. Nada foi feito: peça de novo, e eu mostro como está agora.');
  });

  it('para cada ação há o que dizer ao começar, ao recusar e quando falha, sem prometer o que o aplicativo não confirmou', () => {
    for (const a of ACOES_DOS_APLICATIVOS) {
      expect([comecouNosAplicativos(a), recusadaNosAplicativos(a), sigaDosAplicativos(a)].every((t) => t.length > 10 && !TRACO.test(t))).toBe(true);
      expect([sigaDaAcao(a) === sigaDosAplicativos(a), falhouNosAplicativos(a).includes(ondeConferirOsAplicativos(a))]).toEqual([true, true]);
    }
    expect(sigaDosAplicativos('aplicativo_arrumar')).toContain('só está feito quando ele confirma');
    expect(sigaDosAplicativos('aplicativo_acertar')).toContain('nunca peça o PIN na conversa');
    expect(sigaDosAplicativos('cancelamento_anotar')).toContain('não diga que contestou por ela');
  });
});

describe('o pedido à IA', () => {
  const antes = process.env.LOJAS_NOS_APLICATIVOS;
  afterEach(() => {
    if (antes === undefined) delete process.env.LOJAS_NOS_APLICATIVOS;
    else process.env.LOJAS_NOS_APLICATIVOS = antes;
  });

  it('a regra diz o que ele não faz, e a consulta diz que só lê', () => {
    for (const x of [/o Regem não contesta e não entra lá, nem com o PIN/, /sem acrescentar fato nenhum/, /nunca promete que o dinheiro volta/, /quem entra é a pessoa/, /são só na tela/, /"não consegui ler", nunca "está certo"/])
      expect(REGRA_DOS_APLICATIVOS).toMatch(x);
    expect(REGRA_DOS_APLICATIVOS).not.toMatch(TRACO);
    const d = definicaoDosAplicativos({ type: 'string' });
    expect([d.name, d.input_schema.additionalProperties, d.description.includes('Só lê')]).toEqual([FERRAMENTA_DOS_APLICATIVOS, false, true]);
    expect((FERRAMENTAS as any[]).filter((f) => f.name === FERRAMENTA_DOS_APLICATIVOS)).toHaveLength(1);
  });

  it('desligada, nada disto chega à IA; ligada, a regra, a consulta e as três ações', () => {
    const noPedido = () => {
      const f = ferramentasDaConversa() as any[];
      const acoes: string[] = f.find((x) => x.name === 'propor_acao').input_schema.properties.acao.enum;
      return [f.some((x) => x.name === FERRAMENTA_DOS_APLICATIVOS), ACOES_DOS_APLICATIVOS.filter((a) => acoes.includes(a)).length, instrucoesDaConversa().includes(REGRA_DOS_APLICATIVOS)];
    };
    delete process.env.LOJAS_NOS_APLICATIVOS;
    expect(noPedido()).toEqual([false, 0, false]);
    process.env.LOJAS_NOS_APLICATIVOS = '1';
    expect(noPedido()).toEqual([true, 3, true]);
  });
});

describe('a loja de teste da avaliação', () => {
  const consulta = (assuntoDosAplicativos: string, q = PRES as { nivel: 'presidente' | 'gerente' }, mais: object = {}) => aplicativosNaAvaliacao({ assuntoDosAplicativos, ...mais }, q) as { ok: boolean; dados: any };

  it('o que está diferente, no dia e na hora da avaliação', () => {
    const { dados } = consulta('arrumar');
    expect(dados.diferente.map((x: any) => [x.item, x.onde])).toEqual(expect.arrayContaining([['A loja está fechada', '99'], ['Pudim da casa', 'iFood e 99'], ['X-Bacon', 'iFood']]));
    expect(dados.diferente.find((x: any) => x.item === 'X-Bacon')).toMatchObject({ precoNoCadastro: 32.95, precoNoAplicativo: 34.95, moeda: 'BRL' });
    expect(dados.deProposito).toEqual([expect.objectContaining({ item: 'Salada com frango' })]);
    expect(real(dados.lojasAgora)).toMatch(/99 fechada/);
  });

  it('dos cancelamentos, o que vence amanhã vem primeiro, com o valor em número', () => {
    const { dados } = consulta('cancelamentos');
    expect(dados.pedidosQueEsperam.map((p: any) => [p.pedido, p.valor])).toEqual([['4755', 118.9], ['2207', 58.25], ['4702', 94.2]]);
    expect(dados.aoTodo).toMatchObject({ valor: 177.15, moeda: 'BRL' });
    expect(real(dados.pedidosQueEsperam[0].prazo)).toContain('14/11');
    const um = consulta('cancelamentos', PRES, { pedidoCancelado: '4755' });
    expect(real(um.dados.prova)).toContain('19:06');
    expect(um.dados.textoProntoParaCopiar).toContain('4755');
    expect(consulta('cancelamentos', PRES, { pedidoCancelado: '1' }).ok).toBe(false);
  });

  it('da bebida, os dias até o último e o que falta marcar', () => {
    expect(consulta('bebida').dados).toMatchObject({ diasAteOUltimoDia: 124, jaVale: false, faltaDizerSeTemAlcool: { quantos: 1, nomes: ['Batida de coco'] } });
  });

  it('o gerente não recebe valor nenhum, em assunto nenhum', () => {
    const tudo = real([consulta('arrumar', GERENTE), consulta('cancelamentos', GERENTE), consulta('cancelamentos', GERENTE, { pedidoCancelado: '4755' }), consulta('bebida', GERENTE)]);
    expect(tudo).not.toMatch(/R\$|"valor"|precoNo|BRL|118|32\.95|34\.95/);
    expect(tudo).toContain('4755');
  });
});
