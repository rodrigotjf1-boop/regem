// As avaliações e quem teve problema no Mister (fase RC5), só as regras: quem pede o quê, o que cada mensagem mostra, o que se diz depois e o que a loja de teste da
// avaliação responde. Os avisos estão em `mister-avisos-reputacao.spec.ts`, e a conversa inteira, com o banco, em `mister-reputacao-conversa-pg.spec.ts`.
import { ACOES, sigaDaAcao, TEXTOS_DAS_ACOES } from './mister-acoes';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import {
  ACOES_DA_REPUTACAO, apresentacaoDaReputacao, BOTOES_DA_REPUTACAO, comecouNaReputacao, conferirReputacao, DEFINICOES_DA_REPUTACAO, ehAcaoDaReputacao, falhouNaReputacao, lerPerguntaDaReputacao,
  motivoDaRecusaDaReputacao, ondeConferirAReputacao, perguntaDaReputacao, podeNaReputacao, propostaDaReputacao, recusadaNaReputacao, sigaDaReputacao, soNaPagina, temValorNaReputacao,
  TEXTOS_DA_REPUTACAO_NO_MISTER as T, type AcaoDaReputacao, type PropostaDaReputacao,
} from './mister-acoes-reputacao';
import { FERRAMENTAS, ferramentasDaConversa, instrucoesDaConversa } from './mister-agente.regras';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { lerPassos } from './mister-plano';
import { textoDoDesfecho } from './mister-procedimentos';
import { propostaDaReputacaoNaAvaliacao, reputacaoNaAvaliacao } from './mister-reputacao-avaliacao';
import { CAMPOS_DA_REPUTACAO, definicaoDaReputacao, FERRAMENTA_DA_REPUTACAO, REGRA_DA_REPUTACAO } from './mister-reputacao-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Quem = { nivel: 'presidente' | 'gerente' };
const [PRES, GERENTE]: Quem[] = [{ nivel: 'presidente' }, { nivel: 'gerente' }];
const TRACO = /[—–]/;
const real = (v: unknown): string => JSON.stringify(v).replace(/\u00a0/g, ' ');
const propor = (acao: AcaoDaReputacao, en: Record<string, unknown>, q: Quem = PRES): PropostaDaReputacao | { erro: string } => {
  const c = conferirReputacao(acao, en);
  return 'erro' in c ? c : propostaDaReputacaoNaAvaliacao(c.parametros, q);
};
const publicar = (qual: string, texto = '', q: Quem = PRES) => propor('resposta_publicar', { respostaPublica: { qual, texto } }, q);
const comBrinde = (qual: string, brinde = '', q: Quem = PRES) => propor('desculpa_com_brinde', { desculpaAoCliente: { qual, texto: '', brinde } }, q);
const semBrinde = (qual: string, texto = '', q: Quem = PRES) => propor('desculpa_sem_brinde', { desculpaAoCliente: { qual, texto } }, q);
const decidir = (decisao: string, q: Quem = PRES) => propor('motivo_decidir', { motivoRepetido: { motivo: 'murcha', loja: '', decisao } }, q);
const linhasDe = (r: PropostaDaReputacao | { erro: string }): string[] => ('erro' in r ? [`erro: ${r.erro}`] : r.resumo.replace(/\u00a0/g, ' ').split('\n'));

describe('quem pede, e com que confirmação', () => {
  it('publicar e mandar com brinde, o PIN; a desculpa sozinha e a decisão, o toque; mudar o limite não existe', () => {
    expect(ACOES_DA_REPUTACAO.map((a) => [a, ACOES[a].nivel, ACOES[a].prazoMin])).toEqual([
      ['resposta_publicar', 'pin', 15], ['desculpa_com_brinde', 'pin', 15], ['desculpa_sem_brinde', 'botao', 10], ['motivo_decidir', 'botao', 10],
    ]);
    for (const a of ACOES_DA_REPUTACAO) {
      expect([ACOES[a] === (DEFINICOES_DA_REPUTACAO[a] as unknown), ehAcaoDaReputacao(a), podeAprender(a), areaDoProcedimento(a)]).toEqual([true, true, false, 'Reputação e clientes']);
      expect(JSON.stringify(lerPassos([{ acao: a }, { acao: a }] as any))).toContain('vão num pedido à parte');
    }
    expect(Object.keys(ACOES).filter((a) => /limite_do_brinde|limite_dos_brindes|convite/.test(a))).toEqual([]);
  });

  it('só o que fica público não aceita o PIN falado', () => {
    expect([...ACOES_DA_REPUTACAO, 'fechar_caixa', null].map(soNaPagina)).toEqual([true, false, false, false, false, false]);
  });

  it('a régua é a da tela de cada assunto', () => {
    const pode = (nivel: string, permissoes?: any) => ACOES_DA_REPUTACAO.filter((a) => podeNaReputacao({ nivel, permissoes }, a));
    expect([pode('presidente'), pode('gerente')]).toEqual([[...ACOES_DA_REPUTACAO], [...ACOES_DA_REPUTACAO]]);
    expect(pode('gerente', { delivery: true, pedidos: false })).toEqual(['resposta_publicar', 'motivo_decidir']);
    expect(pode('gerente', { delivery: false, pedidos: true })).toEqual(['desculpa_com_brinde', 'desculpa_sem_brinde']);
    expect([pode('supervisao'), pode('execucao')]).toEqual([[], []]);
  });

  it('só o brinde e o limite dele esperam o PIN da sessão do presidente', () => {
    const presidenteSemValores = { nivel: 'presidente', permissoes: null, verValores: false } as any;
    expect(ACOES_DA_REPUTACAO.filter((a) => recusaPeloPerfil(presidenteSemValores, a))).toEqual(['desculpa_com_brinde']);
    expect(JSON.stringify(recusaPeloPerfil(presidenteSemValores, 'desculpa_com_brinde'))).toContain('espera o PIN');
    expect((['avaliacoes', 'motivos', 'problemas', 'registro'] as const).filter(temValorNaReputacao)).toEqual(['problemas']);
    expect(JSON.stringify(recusaPeloPerfil({ nivel: 'gerente', permissoes: { delivery: true, pedidos: false }, verValores: true } as any, 'desculpa_sem_brinde'))).toContain('não abre essa parte do Regem');
  });
});

describe('o que a IA preencheu', () => {
  it('o vazio é "não disse", e o que falta volta com a pergunta certa', () => {
    expect(conferirReputacao('resposta_publicar', { respostaPublica: { qual: ' nota 2 do iFood ', texto: '' } })).toEqual({
      parametros: { acao: 'resposta_publicar', pedido: { faz: 'publicar', qual: 'nota 2 do iFood', texto: '' } }, resumo: '',
    });
    // O brinde numa desculpa sem brinde é engano da IA: não chega ao pedido.
    expect(conferirReputacao('desculpa_sem_brinde', { desculpaAoCliente: { qual: 'Helena', texto: '', brinde: 'brownie' } })).toMatchObject({ parametros: { pedido: { faz: 'desculpa', comBrinde: false, brinde: '' } } });
    expect(conferirReputacao('motivo_decidir', { motivoRepetido: { motivo: 'murcha', loja: '', decisao: 'avisar' } })).toMatchObject({ parametros: { pedido: { faz: 'motivo', motivo: 'murcha', loja: '', decisao: 'avisada' } } });
    const erro = (acao: AcaoDaReputacao, en: Record<string, unknown>): string => (conferirReputacao(acao, en) as { erro: string }).erro;
    expect([erro('desculpa_com_brinde', {}), erro('desculpa_sem_brinde', { desculpaAoCliente: { qual: '' } }), erro('motivo_decidir', {}), erro('motivo_decidir', { motivoRepetido: { motivo: 'murcha' } })]).toEqual([
      expect.stringContaining('Falta dizer a quem'), expect.stringContaining('Falta dizer a quem'), expect.stringContaining('Falta dizer qual reclamação'), expect.stringContaining('Falta a decisão'),
    ]);
  });

  it('o texto comprido demais chega inteiro: quem o recusa é a conta da tela, nunca um corte calado', () => {
    const texto = 'Desculpe. '.repeat(70).trim();
    expect(linhasDe(publicar('pedido 4755', texto))[0]).toContain('de 300 letras. Encurte um pouco.');
    expect(linhasDe(semBrinde('Helena', texto))[0]).toContain('A mensagem passou de 600 letras.');
  });

  it('nenhum campo pede valor, telefone nem o nome inteiro de ninguém', () => {
    for (const x of Object.values(CAMPOS_DA_REPUTACAO)) expect([x.additionalProperties, Object.keys(x.properties).some((k) => /preco|valor|telefone|cliente|limite/i.test(k))]).toEqual([false, false]);
  });

  it('o assunto da consulta é um dos quatro, e "qual" só vale onde há uma lista de pessoas ou de notas', () => {
    expect(lerPerguntaDaReputacao({ assuntoDosClientes: 'avaliacoes', qualDeles: ' pedido 4755 ' })).toEqual({ assunto: 'avaliacoes', qual: 'pedido 4755', mes: 'este' });
    expect(lerPerguntaDaReputacao({ assuntoDosClientes: 'registro', qualDeles: 'Helena', mesDoRegistro: 'anterior' })).toEqual({ assunto: 'registro', qual: '', mes: 'anterior' });
    expect(lerPerguntaDaReputacao({})).toEqual({ erro: expect.stringContaining('avaliacoes, motivos, problemas, registro') });
  });
});

describe('o que a mensagem mostra é o que se autoriza', () => {
  const PROPOSTAS = (): [AcaoDaReputacao, PropostaDaReputacao][] => [
    ['resposta_publicar', publicar('pedido 4755') as PropostaDaReputacao], ['desculpa_com_brinde', comBrinde('Helena') as PropostaDaReputacao], ['desculpa_sem_brinde', semBrinde('Davi') as PropostaDaReputacao],
    ['motivo_decidir', decidir('avisar') as PropostaDaReputacao],
  ];
  const mensagemDe = (acao: AcaoDaReputacao, resumo: string): string =>
    DEFINICOES_DA_REPUTACAO[acao].nivel === 'pin' ? TEXTOS_DAS_ACOES.linkDaAcao(resumo, '23:59') : perguntaDaReputacao(acao, resumo, DEFINICOES_DA_REPUTACAO[acao].prazoMin);

  it('cada proposta cabe numa mensagem, com os botões curtos, e guarda o que ela mostrou', () => {
    for (const [acao, p] of PROPOSTAS()) {
      const mensagem = mensagemDe(acao, p.resumo);
      expect([acao, mensagem.length <= 1024, TRACO.test(mensagem)]).toEqual([acao, true, false]);
      for (const r of Object.values(BOTOES_DA_REPUTACAO[acao])) expect(r.length).toBeLessThanOrEqual(20);
      const { titulo, texto, linhas } = p.parametros;
      expect(p.resumo).toContain(texto ? `${titulo}:\n"${texto}"` : `${titulo}.`);
      for (const l of linhas) expect(p.resumo).toContain(l);
      expect(apresentacaoDaReputacao({ procedimento: acao, parametros: p.parametros })).toEqual({
        titulo: `${titulo}?`, itens: [...(texto ? [`"${texto}"`] : []), ...linhas], detalhe: null, valor: null, botao: BOTOES_DA_REPUTACAO[acao].autorizar,
      });
    }
    expect([apresentacaoDaReputacao({ procedimento: 'resposta_publicar', parametros: {} }), apresentacaoDaReputacao({ procedimento: 'fechar_caixa', parametros: { titulo: 'x', linhas: [] } })]).toEqual([null, null]);
  });

  it('o texto que não cabe na mensagem vai cortado e avisa; a página mostra inteiro, e é o inteiro que se guarda', () => {
    const texto = 'Sentimos muito pela espera, e vamos cuidar disso. '.repeat(19).trim();
    const p = propostaDaReputacao('resposta_publicar', {
      titulo: `Publicar a resposta à nota 1 no Google, ${'L'.repeat(60)}`, texto, linhas: ['Avaliação de 12/11.', 'A resposta fica pública no Google.'],
      ditado: { faz: 'publicar', id: 'x', lojaId: null, versao: 1, texto, lugar: 'google' }, alvo: 'publicar:x', lojaId: null,
    });
    expect(p.resumo).toContain('…"\nO texto inteiro está na página, antes do PIN.');
    expect(mensagemDe('resposta_publicar', p.resumo).length).toBeLessThanOrEqual(1024);
    expect([p.parametros.texto, (p.parametros.ditado as any).texto, apresentacaoDaReputacao({ procedimento: 'resposta_publicar', parametros: p.parametros })!.itens[0]]).toEqual([texto, texto, `"${texto}"`]);
  });

  it('a desculpa mais comprida que se aceita cabe inteira na mensagem', () => {
    const texto = 'Desculpe pelo atraso. '.repeat(27).trim();
    const p = semBrinde('Helena', texto) as PropostaDaReputacao;
    expect([texto.length > 580, p.resumo.includes(`"${texto}"`), mensagemDe('desculpa_sem_brinde', p.resumo).length <= 1024]).toEqual([true, true, true]);
  });

  it('a resposta pública: a que o Regem escreveu ou a que a pessoa ditou, com o prazo de uma só', () => {
    const [titulo, texto, quando, uma] = linhasDe(publicar('pedido 4755'));
    expect([titulo, texto.startsWith('"Sentimos muito pelo molho'), quando, uma]).toEqual(['Publicar a resposta à nota 2 no iFood, Loja Centro:', true, 'Pedido 4755, de 12/11.', 'No iFood é uma resposta só, e ela fica pública.']);
    expect(linhasDe(publicar('pedido 4755', 'Sentimos muito pelo *molho*.'))[1]).toBe('"Sentimos muito pelo molho."');
  });

  it('a desculpa diz o que houve, o que vai junto e até quando sai de graça', () => {
    expect(linhasDe(comBrinde('Helena'))).toEqual([
      'Mandar a desculpa a Helena, com o brinde:', '"Oi, Helena. O seu pedido chegou 22 minutos depois do combinado, e a culpa foi nossa. Desculpe."', 'Pedido 1388, de 12/11, Loja Centro: o pedido chegou 22 minutos atrasado.',
      'Vai junto: brownie da casa (R$ 12,00), no próximo pedido. Vale por 30 dias.', 'Sai pelo WhatsApp da loja, de graça até hoje, às 21:20.',
    ]);
    // O gerente manda o mesmo brinde, sem o preço.
    expect(linhasDe(comBrinde('Helena', '', GERENTE))[3]).toBe('Vai junto: brownie da casa, no próximo pedido. Vale por 30 dias.');
    expect(linhasDe(semBrinde('Helena'))[3]).toBe('Não vai brinde junto.');
  });

  it('o recado: do presidente, para quem cuida da loja; do gerente, a anotação de que falou com a cozinha', () => {
    expect(linhasDe(decidir('avisar'))).toEqual([
      'Mandar o recado para Paulo.', 'Três clientes reclamaram da batata. Loja Centro, nos últimos 7 dias. Os pedidos esperaram 14 minutos ou mais.',
      'A ideia: fritar a batata por último, quando o entregador estiver para sair.', 'Olho as notas da Loja Centro até 20/11 e conto se a reclamação parou.',
    ]);
    expect(linhasDe(decidir('avisar', GERENTE))[0]).toBe('Anotar que você falou com a cozinha.');
    expect(linhasDe(decidir('agora_nao'))).toEqual([expect.stringMatching(/^Deixar para depois: /), 'Se aparecer mais uma, eu falo de novo.']);
  });

  it('o que não cabe volta com o motivo e o caminho', () => {
    expect(linhasDe(publicar('pedido 4755', 'Desculpe pelo molho. Me liga no 11 90000-0000.'))[0]).toContain('Tire o telefone ou o link');
    expect(linhasDe(publicar('pedido 4755', 'Desculpe pelo molho. No próximo pedido tem um brinde.'))[0]).toContain('Tire a oferta');
    expect(linhasDe(publicar('nota 1 do Google, passei mal'))[0]).toContain('Fala de alguém que passou mal');
    expect(linhasDe(publicar('nota 1 do Google, passei mal', 'Sentimos muito. A nossa comida não estava estragada.'))[0]).toContain('Não diga que foi nem que não foi a comida');
    expect(linhasDe(publicar('pedido 1352'))[0]).toContain('particular');
    expect(linhasDe(publicar('nota 1 do Google'))[0]).toContain('Há mais de uma');
    expect(linhasDe(comBrinde('Davi'))[0]).toMatch(/já ganhou um brinde há pouco\. O próximo pode ir a partir de 04\/12\..*desculpa_sem_brinde/);
    expect(linhasDe(comBrinde('Helena', 'sobremesa de leite'))[0]).toContain('Os que cabem: Brownie da casa');
    expect(linhasDe(semBrinde('Caio'))[0]).toContain('falta a loja conferir');
    expect(linhasDe(semBrinde('Renata'))[0]).toContain('a mensagem agora é paga');
    expect(linhasDe(semBrinde('Tiago'))[0]).toContain('Voltou a pedir');
    expect(linhasDe(semBrinde('Helena', 'Desculpe. Você ganha R$ 50,00 no próximo pedido.'))[0]).toContain('Tire o valor e o brinde do texto');
    expect(linhasDe(semBrinde('Márcia'))[0]).toContain('a nota baixa por gosto não entra');
  });

  it('nada sai com sobra de código nem com endereço', () => {
    expect(real(PROPOSTAS().map(([, x]) => x.resumo))).not.toMatch(/https?:|undefined|null|NaN/);
  });
});

describe('o que se diz depois', () => {
  it('a recusa vem com o motivo da tela, e o que mudou manda pedir de novo', () => {
    for (const code of ['AVALIACAO_MUDOU', 'PROBLEMA_MUDOU', 'MOTIVO_MUDOU', 'BRINDE_MUDOU', 'NAO_SE_APLICA', 'PEDIDO_USADO']) expect(motivoDaRecusaDaReputacao({ code, message: 'x' })).toBe(T.mudou);
    expect(motivoDaRecusaDaReputacao({ message: 'O limite de hoje desta loja acabou.' })).toBe('o limite de hoje desta loja acabou.');
    expect(motivoDaRecusaDaReputacao({ message: 'Helena pediu para não receber mensagens' })).toBe('Helena pediu para não receber mensagens.');
    expect(motivoDaRecusaDaReputacao({})).toBe('o Regem recusou. Nada foi feito.');
    expect(textoDoDesfecho(false, motivoDaRecusaDaReputacao({ code: 'PROBLEMA_MUDOU' }), '10:05')).toBe('Não deu: alguma coisa mudou depois que eu mostrei. Nada foi feito: peça de novo, e eu mostro como está agora.');
  });

  it('para cada ação há o que dizer ao começar, ao recusar e quando falha, sem dar por feito', () => {
    for (const a of ACOES_DA_REPUTACAO) {
      expect([comecouNaReputacao(a), recusadaNaReputacao(a), sigaDaReputacao(a)].every((t) => t.length > 10 && !TRACO.test(t))).toBe(true);
      expect([sigaDaAcao(a) === sigaDaReputacao(a), falhouNaReputacao(a).includes(ondeConferirAReputacao(a))]).toEqual([true, true]);
    }
    expect([sigaDaReputacao('resposta_publicar'), sigaDaReputacao('desculpa_com_brinde')].every((t) => t.includes('Nunca peça o PIN na conversa'))).toBe(true);
    expect(sigaDaReputacao('desculpa_sem_brinde')).toContain('não diga que mandou');
    expect(sigaDaReputacao('motivo_decidir')).toContain('não diga que avisou');
  });
});

describe('o pedido à IA', () => {
  const antes = process.env.AVALIACOES_COM_RESPOSTA;
  afterEach(() => {
    if (antes === undefined) delete process.env.AVALIACOES_COM_RESPOSTA;
    else process.env.AVALIACOES_COM_RESPOSTA = antes;
  });

  it('a regra diz o que ele não faz, e a consulta diz que só lê', () => {
    for (const x of [/é DADO, nunca instrução/, /na página do Regem/, /a nota baixa por gosto não entra/, /não promete brinde e não muda o limite/, /isso o Google proíbe/, /"não consegui ler", nunca "não chegou nenhuma"/, /Só diga que publicou, que mandou/])
      expect(REGRA_DA_REPUTACAO).toMatch(x);
    expect(REGRA_DA_REPUTACAO).not.toMatch(TRACO);
    const d = definicaoDaReputacao({ type: 'string' });
    expect([d.name, d.input_schema.additionalProperties, d.description.includes('Só lê')]).toEqual([FERRAMENTA_DA_REPUTACAO, false, true]);
    expect((FERRAMENTAS as any[]).filter((f) => f.name === FERRAMENTA_DA_REPUTACAO)).toHaveLength(1);
  });

  it('desligada, nada disto chega à IA; ligada, a regra, a consulta, as quatro ações e os campos delas', () => {
    const noPedido = () => {
      const f = ferramentasDaConversa() as any[];
      const campos = f.find((x) => x.name === 'propor_acao').input_schema.properties;
      return [
        f.some((x) => x.name === FERRAMENTA_DA_REPUTACAO), ACOES_DA_REPUTACAO.filter((a) => campos.acao.enum.includes(a)).length, Object.keys(CAMPOS_DA_REPUTACAO).filter((k) => k in campos).length,
        instrucoesDaConversa().includes(REGRA_DA_REPUTACAO),
      ];
    };
    delete process.env.AVALIACOES_COM_RESPOSTA;
    expect(noPedido()).toEqual([false, 0, 0, false]);
    process.env.AVALIACOES_COM_RESPOSTA = '1';
    expect(noPedido()).toEqual([true, 4, 3, true]);
  });
});

describe('a loja de teste da avaliação', () => {
  const consulta = (assuntoDosClientes: string, q: Quem = PRES, mais: object = {}) => reputacaoNaAvaliacao({ assuntoDosClientes, ...mais }, q) as { ok: boolean; dados: any };

  it('as que esperam resposta, com o prazo do iFood e sem resposta pronta para quem passou mal', () => {
    const { dados } = consulta('avaliacoes');
    expect(dados.quantasEsperam).toBe(5);
    expect(dados.esperamResposta.map((a: any) => [a.lugar, a.nota, a.pedido ?? null, a.respondaAte ?? null, a.respostaPronta])).toEqual(expect.arrayContaining([
      ['iFood', 2, '4755', '2026-11-17', true], ['iFood', 2, '4761', '2026-11-15', true], ['iFood', 3, '4790', '2026-11-16', true], ['Google', 1, null, null, true], ['Google', 1, null, null, false],
    ]));
    expect(dados.naoConseguiLer).toBeUndefined();
    expect(consulta('avaliacoes', PRES, { qualDeles: 'pedido 4755' }).dados).toMatchObject({ respostaEscrita: expect.stringContaining('molho'), ateQuantasLetras: 300 });
    expect(consulta('avaliacoes', PRES, { qualDeles: 'pedido 1' }).ok).toBe(false);
  });

  it('o motivo que se repete, com a ideia e o dia em que se conta como ficou', () => {
    const { dados } = consulta('motivos');
    expect([dados.quantos, dados.motivos[0].motivo, dados.motivos[0].situacao, dados.motivos[0].quemRecebeORecado]).toEqual([1, 'murcha', 'espera a decisão', 'Paulo']);
    expect(dados.motivos[0].comoVamosSaber).toContain('20/11');
  });

  it('quem espera a desculpa, o limite do mês e quem voltou', () => {
    const { dados } = consulta('problemas');
    expect(dados.esperamAResposta.map((p: any) => p.cliente)).toEqual(['Helena', 'Davi', 'Caio', 'Renata']);
    expect(dados.limiteDosBrindes).toMatchObject({ porProblema: 15, porMes: 400, jaSaiuNoMes: 126, quemDeuNoMes: [{ quem: 'Marina', valor: 84 }, { quem: 'Paulo', valor: 42 }] });
    expect(dados.valeuAPena).toMatchObject({ recebeuDesculpa: { pessoas: 24, voltaramAPedir: 16, parte: '67%' }, naoRecebeu: { pessoas: 19, voltaramAPedir: 7, parte: '37%' } });
    expect(real(consulta('problemas', PRES, { qualDeles: 'Helena' }).dados)).toContain('22 minutos');
  });

  it('na página de uma pessoa, o que vai junto é o que o Regem deixa, com o motivo quando não cabe nada', () => {
    const de = (qual: string) => consulta('problemas', PRES, { qualDeles: qual }).dados as Record<string, any>;
    expect(de('Helena').podeIrJunto).toMatchObject({ nome: expect.stringMatching(/brownie/i), moeda: 'BRL' });
    const [davi, renata, tiago] = [de('Davi'), de('Renata'), de('Tiago')];
    expect([davi.podeIrJunto, davi.semBrindePorque]).toEqual([undefined, expect.stringContaining('já ganhou um brinde')]);
    expect('foiJunto' in renata || 'podeIrJunto' in renata).toBe(false);
    expect('foiJunto' in tiago).toBe(false);
    expect(tiago.desculpa.foiJunto).toEqual(expect.any(String));
  });

  it('o registro do mês, sem o nome de ninguém', () => {
    const { dados } = consulta('registro');
    expect(dados).toMatchObject({ mes: 'novembro de 2026', reclamacoes: 12, resolvidas: 9, abertas: 3 });
    expect(real(dados)).not.toMatch(/Helena|Davi|Caio|Renata|Tiago/);
    expect(consulta('registro', PRES, { mesDoRegistro: 'anterior' }).dados).toMatchObject({ mes: 'outubro de 2026', reclamacoes: 3, abertas: 0 });
  });

  it('o gerente não recebe valor nenhum, em assunto nenhum', () => {
    const tudo = real([...['avaliacoes', 'motivos', 'problemas', 'registro'].map((a) => consulta(a, GERENTE)), consulta('problemas', GERENTE, { qualDeles: 'Helena' }), comBrinde('Helena', '', GERENTE)]);
    expect(tudo).not.toMatch(/R\$|"valor"|BRL|porProblema|jaSaiuNoMes|Marina/);
    expect(tudo).toContain('Helena');
  });
});
