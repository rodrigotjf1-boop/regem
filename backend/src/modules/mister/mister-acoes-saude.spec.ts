// O que o Mister grava da saúde e segurança (SS4): quem pode, o que a mensagem com os botões mostra, o que a proposta guarda e o que se diz no fim.
import type { AcidenteDitado } from '../saude-trabalho/ditado-do-acidente';
import { vouAbrir, vouAnotar, vouPassar, type TarefaSemTreino } from '../saude-trabalho/saude-na-conversa';
import type { Pronto } from '../saude-trabalho/saude-pelo-mister.service';
import { ACOES, conferirAcao, sigaDaAcao } from './mister-acoes';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import {
  ACOES_DA_SAUDE, ACOES_DO_ACIDENTE, alvoDeAbrir, alvoDeAnotar, alvoDePassar, apresentacaoDaSaude, BOTOES_DA_SAUDE, cabeNaMensagem, comecouASaude, DEFINICOES_DA_SAUDE, ehAcaoDaSaude,
  falhouNaSaude, motivoDaRecusaDaSaude, naAuditoriaDaSaude, ondeConferirASaude, oQueFicaDaSaude, perguntaDaSaude, preparada, QUEM_CUIDA_DA_SAUDE, recusadaNaSaude, respostaDaSaude,
  semAcessoASaude, sigaDaSaude, TEXTOS_DA_SAUDE_NO_MISTER as T, veASaude, type AcaoDaSaude, type PropostaDaSaude,
} from './mister-acoes-saude';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { FERRAMENTAS } from './mister-agente.regras';
import { textoDoDesfecho } from './mister-procedimentos';
import { lerPassos } from './mister-plano';

const CENTRO = '00000000-0000-4000-8000-0000000000c1';
const CASO = '00000000-0000-4000-8000-0000000000a1';
const HOJE = '2027-02-22';
/** Quem se machucou, e o que aconteceu. */
const O_QUE_ACONTECEU = /Bia|21:40|cesto|fritadeira|mão|UPA|Téo/i;

const DITO: AcidenteDitado = {
  pessoa: { id: 'bia', nome: 'Bia' }, dia: HOJE, hora: '21:40',
  respostas: { fazia: 'Tirando o cesto da fritadeira nova', onde: 'na fritadeira nova', viu: 'Téo', atendida: true, atendidaOnde: 'na UPA', parte: 'mao_direita', equipamento: 'nao_sei' },
};
const FICHA = { nome: 'Bia', loja: { id: CENTRO, nome: 'Loja Centro' }, hoje: HOJE, respostas: { dia: HOJE, hora: '21:40' } } as unknown as Parameters<typeof vouAnotar>[0];
const TAREFA: TarefaSemTreino = {
  id: 't1', titulo: 'Conferir o moedor', horario: '10:20', loja: { id: CENTRO, nome: 'Loja Centro' }, maquina: 'moedor', dono: { id: 'teo', nome: 'Téo' }, porque: 'Téo ainda não fez o treino do moedor.',
  treinaram: [{ id: 'rafael', nome: 'Rafael' }, { id: 'ana', nome: 'Ana' }], quem: [{ id: 'ana', nome: 'Ana' }],
} as unknown as TarefaSemTreino;

const deAbrir = (): PropostaDaSaude => {
  const ditado = { pessoa: 'bia', dia: HOJE, hora: '21:40', respostas: DITO.respostas };
  return preparada('acidente_abrir', { ...vouAbrir(DITO, 'Loja Centro', HOJE, 'Auxiliar de cozinha'), lojaId: CENTRO, ditado } as Pronto<typeof ditado>, alvoDeAbrir(ditado));
};
const deAnotar = (respostas: Record<string, unknown> = { equipamento: 'sem', viu: 'Téo' }): PropostaDaSaude => {
  const ditado = { caso: CASO, respostas, antes: {} } as never;
  return preparada('acidente_anotar', { ...vouAnotar(FICHA, respostas as never), lojaId: CENTRO, ditado }, alvoDeAnotar(ditado));
};
const dePassar = (): PropostaDaSaude => {
  const para = { id: 'ana', nome: 'Ana' };
  const ditado = { tarefa: 't1', titulo: TAREFA.titulo, dono: 'teo', para } as never;
  return preparada('passar_tarefa_da_maquina', { ...vouPassar(TAREFA, para), lojaId: CENTRO, ditado }, alvoDePassar(ditado));
};
const PROPOSTAS = (): [AcaoDaSaude, PropostaDaSaude][] => [['acidente_abrir', deAbrir()], ['acidente_anotar', deAnotar()], ['passar_tarefa_da_maquina', dePassar()]];

describe('quem pode, e com que confirmação', () => {
  const recusa = (e: object, a: AcaoDaSaude) => recusaPeloPerfil({ verValores: false, presa: null, permissoes: {}, ...e } as unknown as Parameters<typeof recusaPeloPerfil>[0], a);
  const COM = { ponto_gerencial: true, checklist: true };

  it('três ações de um toque; mandar ao contador, anotar o número e nomear não estão entre elas', () => {
    expect(ACOES_DA_SAUDE).toEqual(['acidente_abrir', 'acidente_anotar', 'passar_tarefa_da_maquina']);
    for (const a of ACOES_DA_SAUDE) {
      expect(ACOES[a]).toBe(DEFINICOES_DA_SAUDE[a]);
      expect([ACOES[a].id, ACOES[a].nivel, ehAcaoDaSaude(a), areaDoProcedimento(a)]).toEqual([a, 'botao', true, 'Pessoas']);
      expect(`${a} ${ACOES[a].nome}`).not.toMatch(/mandar|contador|numero|comunica|nomear/i);
    }
    // A ficha espera 1 hora: quem socorre alguém não olha o celular na hora.
    expect(ACOES_DA_SAUDE.map((a) => ACOES[a].prazoMin)).toEqual([60, 60, 10]);
    expect(ehAcaoDaSaude('prazo_anotar')).toBe(false);
  });

  it('a ficha pede o Gerenciamento de ponto, como a tela; a tarefa, a permissão de Tarefas', () => {
    for (const a of ACOES_DA_SAUDE) expect([recusa({ nivel: 'presidente' }, a), recusa({ nivel: 'gerente', permissoes: COM }, a)]).toEqual([null, null]);
    for (const a of ACOES_DO_ACIDENTE) {
      for (const e of [{ nivel: 'gerente', permissoes: { checklist: true, ponto_gerencial: false } }, { nivel: 'supervisao', permissoes: COM }, { nivel: 'execucao', permissoes: COM }]) {
        expect(recusa(e, a)).toEqual({ erro: T.acidenteSemAcesso, motivo: expect.objectContaining({ motivo: 'perfil', quemPode: QUEM_CUIDA_DA_SAUDE }) });
      }
    }
    expect(recusa({ nivel: 'gerente', permissoes: { ponto_gerencial: true, checklist: false } }, 'passar_tarefa_da_maquina')).not.toBeNull();
    // Quem não abre a ficha ainda ouve o que importa: o 192 e avisar o presidente.
    expect(T.acidenteSemAcesso).toMatch(/Diga o 192 primeiro e, depois, para avisar o presidente agora/);
  });

  it('ler segue a mesma régua da tela', () => {
    const ve = (nivel: string, permissoes: object | null) => veASaude({ nivel, permissoes } as Parameters<typeof veASaude>[0]);
    expect([ve('presidente', null), ve('gerente', COM), ve('gerente', { ponto_gerencial: false }), ve('supervisao', COM), ve('execucao', COM), ve('suporte', COM)]).toEqual([true, true, false, false, false, false]);
    expect(semAcessoASaude()).toEqual({ ok: false, dados: expect.objectContaining({ erro: T.semAcesso, motivo: 'perfil', quemPode: QUEM_CUIDA_DA_SAUDE }) });
  });

  it('o que a IA mandou só entra na proposta depois de conferido com a loja; num plano, não entra', () => {
    for (const a of ACOES_DA_SAUDE) {
      expect(conferirAcao(a, { acidente: { quem: 'Bia', fazia: 'o que ela contou' }, tarefaDaMaquina: { tarefa: 'x' }, pessoal: { ditado: {} }, lojaId: CENTRO }, new Date('2027-02-22T22:00:00Z'))).toEqual({
        parametros: { acao: a }, resumo: '',
      });
      expect(lerPassos([{ acao: 'aceitar_pedido', numero: '12' }, { acao: a }])).toEqual({ erro: `Passo 2: ${T.noPlano}` });
      expect(podeAprender(a)).toBe(false);
    }
  });
});

describe('a proposta', () => {
  it('a mensagem mostra o que a pessoa contou; à IA, à memória e ao resto da proposta vai o mesmo sem isso', () => {
    for (const [acao, p] of PROPOSTAS()) {
      expect(p.unidadeId).toBe(CENTRO);
      const { pessoal, ...resto } = p.parametros as { pessoal: { linhas: string[]; ditado: object } };
      expect(Object.keys(resto).sort()).toEqual(['acao', 'linhas', 'lojaId', 'titulo']);
      expect(p.resumo).toBe([`${resto['titulo' as never]}.`, ...pessoal.linhas].join('\n'));
      if (acao !== 'passar_tarefa_da_maquina') {
        expect([p.resumo, JSON.stringify(pessoal)].every((t) => O_QUE_ACONTECEU.test(t))).toBe(true);
        expect(JSON.stringify([p.paraAIa, resto])).not.toMatch(O_QUE_ACONTECEU);
      }
    }
    expect(deAbrir().paraAIa).toBe('Abrir a ficha de quem se machucou.\nLoja: Loja Centro\nQuando: hoje\n6 respostas da ficha');
    // A passagem fala de quem está no turno, e não da saúde de ninguém: a IA lê a mesma mensagem.
    expect(dePassar().paraAIa).toBe(dePassar().resumo);
  });

  it('o mesmo pedido corrigido troca o anterior; respostas diferentes da mesma ficha convivem', () => {
    const [so, corrigida] = [deAnotar({ equipamento: 'sem' }), deAnotar({ equipamento: 'estava' })];
    expect(so.alvo).toBe(corrigida.alvo);
    expect(deAnotar({ viu: 'Téo' }).alvo).not.toBe(so.alvo);
    // A ordem em que a IA manda os campos não muda o pedido.
    expect(deAnotar({ viu: 'Téo', equipamento: 'sem' }).alvo).toBe(deAnotar({ equipamento: 'sem', viu: 'Téo' }).alvo);
    expect(alvoDeAbrir({ pessoa: 'bia', dia: HOJE, hora: null, respostas: {} })).toBe(alvoDeAbrir({ pessoa: 'bia', dia: HOJE, hora: '21:40', respostas: DITO.respostas }));
  });

  it('a pergunta no fim diz por quanto tempo vale; a IA avisa dos botões e não diz que já fez', () => {
    const fim = (acao: AcaoDaSaude) => perguntaDaSaude(acao, 'Resumo.', ACOES[acao].prazoMin);
    expect(ACOES_DA_SAUDE.map(fim)).toEqual([
      'Resumo.\n\nAbro a ficha assim? A pergunta vale por 1 hora.', 'Resumo.\n\nGuardo assim? A pergunta vale por 1 hora.', 'Resumo.\n\nPasso assim? A pergunta vale por 10 minutos.',
    ]);
    for (const a of ACOES_DA_SAUDE) {
      const { autorizar, naoAgora } = BOTOES_DA_SAUDE[a];
      expect(sigaDaAcao(a)).toBe(sigaDaSaude(a));
      expect(sigaDaSaude(a)).toContain(`"${autorizar}" e "${naoAgora}"`);
      expect(sigaDaSaude(a)).toMatch(/não diga que (abriu|guardou|passou)/);
      // O botão do WhatsApp corta em 20 letras.
      for (const t of [autorizar, naoAgora]) expect(t.length).toBeLessThanOrEqual(20);
    }
    // Na ficha, o 192 vem antes de tudo.
    expect(sigaDaSaude('acidente_abrir')).toMatch(/^Se ainda não disse, comece por "Ela precisa de ajuda agora\? Ligue 192\."/);
    expect(ACOES_DA_SAUDE.map(comecouASaude)).toEqual(['Abrindo a ficha agora…', 'Guardando agora…', 'Passando agora…']);
  });

  it('o que não cabe na mensagem com botões não vira proposta: a pessoa autoriza o que leu inteiro', () => {
    expect(PROPOSTAS().every(([acao, p]) => cabeNaMensagem(acao, p.resumo))).toBe(true);
    const longa = { ...DITO, respostas: { ...DITO.respostas, fazia: 'a'.repeat(300), onde: 'b'.repeat(120), viu: 'c'.repeat(80), atendidaOnde: 'd'.repeat(80) }, pessoa: { id: 'x', nome: 'Nome '.repeat(24).trim() } };
    const { titulo, linhas } = vouAbrir(longa, 'Loja '.repeat(24).trim(), HOJE, 'Auxiliar de cozinha');
    expect(cabeNaMensagem('acidente_abrir', [`${titulo}.`, ...linhas].join('\n'))).toBe(false);
    expect(T.comprido).toMatch(/em menos palavras .* ou preencher na tela, em Pessoas › Saúde e segurança, em Acidentes\.$/);
  });

  it('em Mister › Para você: enquanto espera, o que a mensagem mostrou; depois, as linhas sem nome', () => {
    for (const [procedimento, { parametros }] of PROPOSTAS()) {
      const pessoal = parametros.pessoal as { linhas: string[] };
      expect(apresentacaoDaSaude({ procedimento, parametros })).toEqual({ titulo: `${parametros.titulo}?`, itens: pessoal.linhas, detalhe: null, valor: null, botao: BOTOES_DA_SAUDE[procedimento].autorizar });
      const { pessoal: _, ...depois } = parametros;
      expect(apresentacaoDaSaude({ procedimento, parametros: depois })!.itens).toEqual(parametros.linhas);
    }
    expect(apresentacaoDaSaude({ procedimento: 'prazo_anotar', parametros: { titulo: 'x', linhas: [] } })).toBeNull();
    for (const parametros of [undefined, {}, { titulo: 'x' }, { titulo: 'x', linhas: 'y' }]) expect(apresentacaoDaSaude({ procedimento: 'acidente_abrir', parametros })).toBeNull();
  });
});

describe('o desfecho', () => {
  it('na proposta fica a primeira parte, sem o endereço nem o que falta; a auditoria só diz onde está', () => {
    const inteiro = 'Caso aberto. A loja tem até amanhã, terça, 23/02 para comunicar. Vale mesmo que a pessoa não fique fora.\n\nAinda falta saber: quem viu.\n\nA ficha: https://app.exemplo/x';
    expect(oQueFicaDaSaude(inteiro)).toBe('Caso aberto. A loja tem até amanhã, terça, 23/02 para comunicar. Vale mesmo que a pessoa não fique fora.');
    expect(oQueFicaDaSaude(T.venceu)).toBe(T.venceu);
    expect(ACOES_DA_SAUDE.map(naAuditoriaDaSaude)).toEqual([
      'O que mudou está em Pessoas › Saúde e segurança, em Acidentes.', 'O que mudou está em Pessoas › Saúde e segurança, em Acidentes.', 'O que mudou está em Tarefas.',
    ]);
    expect(ondeConferirASaude('passar_tarefa_da_maquina')).toBe('Tarefas');
  });

  it('o "Agora não" da ficha lembra que o prazo corre do mesmo jeito', () => {
    expect(recusadaNaSaude('acidente_abrir')).toMatch(/^Certo, não abri a ficha\. O prazo para comunicar corre do mesmo jeito: a loja tem até o dia útil seguinte\./);
    expect([recusadaNaSaude('acidente_anotar'), recusadaNaSaude('passar_tarefa_da_maquina')]).toEqual(['Certo, não guardei nada.', 'Certo, a tarefa ficou como estava.']);
  });

  it('depois de "Não deu:", a frase começa em minúscula e diz que nada foi gravado; a recusa da tela vem inteira', () => {
    for (const t of [T.desligado, T.perdeuOAcesso, T.venceu]) expect(textoDoDesfecho(false, t, '10:00')).toMatch(/^Não deu: [a-záéíóú].*Nada foi gravado/);
    for (const a of ACOES_DA_SAUDE) expect(falhouNaSaude(a)).toBe(`algo falhou no meio. Confira em ${ondeConferirASaude(a)} antes de pedir de novo.`);
    expect(motivoDaRecusaDaSaude({ message: 'O dia não pode ser depois de hoje.' })).toBe('o dia não pode ser depois de hoje.');
    expect(motivoDaRecusaDaSaude({ message: 'Esse caso não existe mais' })).toBe('esse caso não existe mais.');
    for (const r of [{}, { message: '' }, { message: '  ' }]) expect(motivoDaRecusaDaSaude(r)).toBe('o Regem recusou. Nada foi gravado.');
  });

  it('o que não é desta pessoa volta à IA com quem pode e um caminho; o resto, como a área respondeu', () => {
    expect(respostaDaSaude({ ok: false, dados: { erro: 'Os acidentes são com o presidente.' }, rota: null, quemPode: 'o presidente' })).toEqual({
      ok: false, dados: { erro: 'Os acidentes são com o presidente.', motivo: 'perfil', porQue: expect.any(String), caminhos: ['avisar o presidente agora'], quemPode: 'o presidente' },
    });
    expect(respostaDaSaude({ ok: true, dados: { pessoas: [] }, rota: '/x' })).toEqual({ ok: true, dados: { pessoas: [] } });
  });
});

describe('o que a IA pode mandar', () => {
  it('os campos não têm lugar para o que o médico disse, para o que a pessoa tem nem para a culpa', () => {
    const { acidente, tarefaDaMaquina } = (FERRAMENTAS.find((f) => f.name === 'propor_acao')!.input_schema as unknown as { properties: Record<string, { properties: object }> }).properties;
    expect(Object.keys(acidente.properties)).toEqual(['quem', 'dia', 'hora', 'fazia', 'onde', 'viu', 'atendida', 'atendidaOnde', 'atendidaHora', 'parte', 'equipamento']);
    expect(Object.keys(tarefaDaMaquina.properties)).toEqual(['tarefa', 'paraQuem']);
    // No plano (vários passos com um botão só) eles nem existem.
    const passo = JSON.stringify(FERRAMENTAS.find((f) => f.name === 'propor_plano'));
    expect(ACOES_DA_SAUDE.filter((a) => passo.includes(a))).toEqual([]);
    expect(passo).not.toMatch(/"acidente"|tarefaDaMaquina/);
  });
});
