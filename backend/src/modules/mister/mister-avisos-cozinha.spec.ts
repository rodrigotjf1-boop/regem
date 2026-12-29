import { perfilPadrao } from '../../auth/permissoes';
import { oQueNaoPodeDizer } from '../seguranca-alimentos/textos-proibidos.teste-spec';
import { areaDoAviso } from './mister-areas';
import { conferirRegras, destinosAceitos, textoDoAviso, tipoDoAviso } from './mister-avisos.regras';
import { deveEscrever } from './mister-avisos-escritos';
import { GRUPOS_DE_AVISO_ESCRITO } from './mister-conversa-config.service';
import { ehAvisoObrigatorio } from './mister-travas';
import {
  AVISOS_DA_COZINHA, botoesDoAvisoDaCozinha, CABEM, comoFica, cozinhaPelaConexao, cozinhaPodeIrA, detalheQueCabe, diaDeLembrar, ehAvisoDaCozinha, jaSabeDaCozinha, naSemana, oDaChave,
  prazoNaCozinha, saiuDosAvisosDaCozinha, seNinguemResponderNaCozinha, situacaoDaCozinha, type AssuntoDaCozinha, type TipoDaCozinha,
} from './mister-avisos-cozinha';
import { lerBotaoDaCozinha } from './mister-cozinha-toques';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// O QUE É DE TODOS OS AVISOS DA COZINHA: quem recebe, quem já sabe, os botões e o tamanho do texto.

const AVISO = '00000000-0000-4000-8000-0000000000f1';
const [MARINA, PAULO] = ['00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a3'];
const TIPO: Record<AssuntoDaCozinha, TipoDaCozinha> = {
  fora: 'cozinha_medida', faltou: 'cozinha_medida', recolhido: 'cozinha_recolhido', caso: 'cozinha_passou_mal', surto: 'cozinha_passou_mal', voltar: 'cozinha_passou_mal',
  regra: 'cozinha_regra_nova', etiqueta: 'cozinha_cadastro', prato: 'cozinha_cadastro',
};
const ASSUNTOS = Object.keys(TIPO) as AssuntoDaCozinha[];
const aviso = (assunto: AssuntoDaCozinha, dados: Record<string, unknown> = {}) => ({ id: AVISO, tipo: TIPO[assunto], dados: { assunto, ...dados } });
const doGerente = perfilPadrao('gerente').permissoes;
const nada = Object.fromEntries(Object.entries(doGerente).map(([k, v]) => [k, typeof v === 'object' ? { ver: false, criar: false, editar: false, excluir: false } : false])) as any;

it('os cinco tipos cobrem os nove assuntos', () => {
  expect(new Set(Object.values(TIPO))).toEqual(new Set(AVISOS_DA_COZINHA));
  expect([ehAvisoDaCozinha('cozinha_medida'), ehAvisoDaCozinha('saude_lembrete'), ehAvisoDaCozinha(null)]).toEqual([true, false, false]);
});

describe('em Mister › Avisos e relatórios', () => {
  it('os cinco nascem ligados e comuns, em "Na loja", cada um para quem resolve', () => {
    expect(AVISOS_DA_COZINHA.map((t) => [t, textoDoAviso({ tipo: t, titulo: 'T', detalhe: null }).split(' ')[0], tipoDoAviso(t).padrao.destinos])).toEqual([
      ['cozinha_medida', '🌡️', ['gerente']],
      ['cozinha_recolhido', '⚠️', ['presidente', 'gerente']],
      ['cozinha_passou_mal', '🔴', ['presidente', 'gerente']],
      ['cozinha_regra_nova', '📋', ['presidente']],
      ['cozinha_cadastro', '🏷️', ['gerente']],
    ]);
    for (const t of AVISOS_DA_COZINHA) {
      expect(tipoDoAviso(t)).toMatchObject({ grupo: 'Na loja', jaFunciona: true, padrao: { ligado: true, escalaMin: null, escalaPara: [], parametro: null } });
      // Virar obrigatório espera o sim do dono.
      expect([t, ehAvisoObrigatorio(t), areaDoAviso(t)]).toEqual([t, false, 'Segurança dos alimentos']);
    }
  });

  it('a empresa desliga, ou escolhe entre o presidente e o gerente; a tela, o KDS e o Atendimento não recebem', () => {
    const regra = { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null };
    for (const tipo of AVISOS_DA_COZINHA) {
      const salva = (x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
      expect(destinosAceitos(tipo)).toEqual(['presidente', 'gerente']);
      expect(salva()).toEqual([{ tipo, regra }]);
      expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      for (const x of [{ destinos: ['tela'] }, { destinos: ['gerente', 'kds'] }, { destinos: ['atendimento'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
        expect(salva(x).erro).toBe(`"${tipoDoAviso(tipo).titulo}" vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver".`);
    }
  });

  it('o texto é sempre o do Regem, e o que a tela diz deles não promete o que o Mister não faz', () => {
    for (const t of AVISOS_DA_COZINHA) {
      for (const fase of ['abriu', 'escalou']) expect(deveEscrever(t, fase, GRUPOS_DE_AVISO_ESCRITO)).toBe(false);
      const { titulo, descricao } = tipoDoAviso(t);
      expect([oQueNaoPodeDizer(titulo), oQueNaoPodeDizer(descricao)]).toEqual([[], []]);
    }
  });
});

describe('quem recebe', () => {
  it('o presidente recebe todos; o gerente de fábrica também; a equipe e o suporte, nenhum', () => {
    for (const a of ASSUNTOS) {
      expect([a, cozinhaPodeIrA(aviso(a), { nivel: 'presidente' }), cozinhaPodeIrA(aviso(a), { nivel: 'gerente' })]).toEqual([a, true, true]);
      for (const nivel of ['supervisao', 'execucao', 'suporte', '']) expect(cozinhaPodeIrA(aviso(a), { nivel, permissoes: doGerente })).toBe(false);
    }
  });

  it('o gerente sem a tela do assunto no perfil fica de fora dele, e só dele', () => {
    const com = (p: Record<string, unknown>): AssuntoDaCozinha[] => ASSUNTOS.filter((a) => cozinhaPodeIrA(aviso(a), { nivel: 'gerente', permissoes: { ...nada, ...p } }));
    expect(com({})).toEqual([]);
    expect(com({ checklist: true })).toEqual(['fora', 'faltou', 'recolhido', 'regra']);
    expect(com({ pedidos: true })).toEqual(['caso', 'surto', 'voltar']);
    expect(com({ loja: true })).toEqual(['prato']);
    expect(com({ estoque: { ver: true, criar: true, editar: false, excluir: false } })).toEqual(['recolhido']);
    expect(com({ estoque: { ver: true, criar: false, editar: true, excluir: false } })).toEqual(['recolhido', 'etiqueta']);
  });

  it('um aviso daqui que não diz o assunto não vai ao gerente, e o de outra peça não é conferido aqui', () => {
    for (const dados of [undefined, {}, { assunto: 'constructor' }, { assunto: 'apagar' }]) expect(cozinhaPodeIrA({ tipo: 'cozinha_medida', dados }, { nivel: 'gerente' })).toBe(false);
    expect(cozinhaPodeIrA({ tipo: 'pedido_parado' }, { nivel: 'gerente' })).toBe(true);
  });

  it('quem já sabe: só a pessoa que está na lista do aviso', () => {
    const a = aviso('fora', { jaSabe: [MARINA] });
    expect([jaSabeDaCozinha(a, MARINA), jaSabeDaCozinha(a, PAULO), jaSabeDaCozinha(a, null), jaSabeDaCozinha(aviso('fora'), MARINA)]).toEqual([true, false, false, false]);
    expect(jaSabeDaCozinha({ tipo: 'outra_peca', dados: { jaSabe: [MARINA] } }, MARINA)).toBe(false);
  });
});

describe('o que já foi avisado', () => {
  const visto = (chave: string, aberto: boolean, abertoEm: string, dados: Record<string, unknown> = {}): VistoDaEmpresa =>
    ({ tenantId: 'e', unidadeId: null, tipo: 'cozinha_medida', chave, aberto, titulo: 't', detalhe: 'd', dados, abertoEm }) as any;

  it('o aberto vence; sem ele, o último que fechou', () => {
    const lista = [visto('a', false, '2027-01-01T10:00:00Z'), visto('a', false, '2027-01-03T10:00:00Z', { n: 3 }), visto('b', true, '2027-01-02T10:00:00Z')];
    expect(oDaChave(lista, 'a')?.dados).toEqual({ n: 3 });
    expect(oDaChave([...lista, visto('a', true, '2027-01-02T10:00:00Z', { n: 2 })], 'a')?.dados).toEqual({ n: 2 });
    expect(oDaChave(lista, 'c')).toBeUndefined();
  });

  it('o que não deu para ler continua igual, sem as marcas que são da volta', () => {
    const s = comoFica(visto('a', true, '2027-01-01T10:00:00Z', { assunto: 'fora', marco: 'fora', marcoAnterior: 'x', cientes: [1], envioEm: 'x', fechou: 'resolvido' }));
    expect(s).toEqual({ tenantId: 'e', unidadeId: null, tipo: 'cozinha_medida', chave: 'a', titulo: 't', detalhe: 'd', dados: { assunto: 'fora', marco: 'fora' } });
  });
});

describe('o texto', () => {
  const linha = (letra: string, n: number): string => letra.repeat(n);

  it('o que cabe sai inteiro, sem as linhas vazias', () => {
    expect(detalheQueCabe('Título', ['um', null, '', false, 'dois'])).toBe('um\ndois');
  });

  it('o que passa perde as linhas do meio, de baixo para cima; a primeira e a última ficam', () => {
    expect(detalheQueCabe('T', [linha('a', 300), linha('b', 300), linha('c', 300), linha('d', 300), linha('e', 200)])).toBe([linha('a', 300), linha('b', 300), linha('e', 200)].join('\n'));
  });

  it('e o texto comprido demais de uma linha só é cortado, sem passar do tamanho', () => {
    const titulo = linha('t', 100);
    const t = detalheQueCabe(titulo, [linha('a', 1500), 'O que fazer.']);
    expect(titulo.length + t.length).toBeLessThanOrEqual(CABEM);
    expect(t).toMatch(/^a+…\nO que fazer\.$/);
  });

  it('todo aviso daqui diz que não tem "resolvido": quando fecha, fecha calado', () => {
    expect(situacaoDaCozinha({ tenantId: 'e', unidadeId: null, tipo: 'cozinha_medida', chave: 'a' }, 'T', ['um'], { assunto: 'fora', marco: 'fora' }).dados).toEqual({ assunto: 'fora', marco: 'fora', semResolvido: true });
  });
});

describe('os botões', () => {
  const HOJE = '2027-01-19';
  const de = (a: Parameters<typeof botoesDoAvisoDaCozinha>[0], quem?: string, hoje = HOJE): [string, string][] =>
    botoesDoAvisoDaCozinha(a, quem, hoje).map((b) => {
      const lido = lerBotaoDaCozinha(b.id);
      expect(lido?.alvo).toBe(AVISO);
      expect(b.titulo.length).toBeLessThanOrEqual(20);
      return [lido!.toque, b.titulo];
    });

  it('os do desenho, em cada assunto', () => {
    expect(de(aviso('fora'))).toEqual([]);
    expect(de(aviso('faltou'))).toEqual([]);
    expect(de(aviso('recolhido', { quemConfere: { id: MARINA, nome: 'Marina Alves' } }))).toEqual([['pedir', 'Pedir para Marina'], ['pratos', 'Ver os pratos']]);
    expect(de(aviso('caso', { tirar: true }))).toEqual([['juntei', 'Ver o que juntei'], ['tirar', 'Tirar de venda']]);
    expect(de(aviso('surto', { tirar: false }))).toEqual([['juntei', 'Ver o que juntei']]);
    expect(de(aviso('voltar'))).toEqual([['juntei', 'Ver o que juntei']]);
    expect(de(aviso('regra', { rascunhos: 4, lembrarEm: '2027-01-21' }))).toEqual([['rascunhos', 'Ver os rascunhos'], ['lembrar', 'Me lembre na quinta']]);
    expect(de(aviso('regra', { rascunhos: 0, lembrarEm: '2027-01-21' }))).toEqual([['abrir', 'Ver o que falta'], ['lembrar', 'Me lembre na quinta']]);
    expect(de(aviso('etiqueta', { de: 5, para: 3, outros: 2 }))).toEqual([['mudar', 'Mudar para 3 dias'], ['outros', 'Ver os outros']]);
    expect(de(aviso('etiqueta', { de: 4, para: 1 }))).toEqual([['mudar', 'Mudar para 1 dia']]);
    expect(de(aviso('prato'))).toEqual([['abrir', 'Abrir no Regem']]);
  });

  it('o que o botão diz vai nele: a pessoa e os prazos da mensagem, e não os que o aviso tiver depois', () => {
    const mostram = (a: Parameters<typeof botoesDoAvisoDaCozinha>[0]) => botoesDoAvisoDaCozinha(a, undefined, HOJE).map((b) => lerBotaoDaCozinha(b.id)!.mostrou);
    expect(mostram(aviso('recolhido', { quemConfere: { id: MARINA, nome: 'Marina Alves' } }))).toEqual([MARINA, undefined]);
    expect(mostram(aviso('etiqueta', { de: 5, para: 3, outros: 2 }))).toEqual(['5-3', undefined]);
    // O botão da tela e do WhatsApp tem até 120 letras.
    for (const b of botoesDoAvisoDaCozinha(aviso('recolhido', { quemConfere: { id: MARINA, nome: 'Marina Alves' } }), undefined, HOJE)) expect(b.id.length).toBeLessThanOrEqual(120);
  });

  it('o "pedir" não é oferecido à própria pessoa, nem sem ninguém para conferir; o nome comprido sai sem ele', () => {
    const a = aviso('recolhido', { quemConfere: { id: MARINA, nome: 'Marina Alves' } });
    expect(de(a, MARINA)).toEqual([['pratos', 'Ver os pratos']]);
    expect(de(a, PAULO)).toHaveLength(2);
    expect(de(aviso('recolhido', { quemConfere: null }))).toEqual([['pratos', 'Ver os pratos']]);
    expect(de(aviso('recolhido', { quemConfere: { id: MARINA, nome: 'Wellingtonson Prado' } }))[0]).toEqual(['pedir', 'Pedir a conferência']);
  });

  it('"me lembre" cabe em todos os dias da semana', () => {
    const dias = ['2027-01-17', '2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22', '2027-01-23'];
    expect(dias.map(naSemana)).toEqual(['no domingo', 'na segunda', 'na terça', 'na quarta', 'na quinta', 'na sexta', 'no sábado']);
    for (const lembrarEm of dias) expect(de(aviso('regra', { rascunhos: 1, lembrarEm }), undefined, '2027-01-16')[1]).toEqual(['lembrar', `Me lembre ${naSemana(lembrarEm)}`]);
  });

  it('o dia do "me lembre" é o que a mensagem disse; se ele já passou, é daqui a dois dias', () => {
    const d = { lembrarEm: '2027-01-21' };
    expect([HOJE, '2027-01-20', '2027-01-21', '2027-02-03'].map((hoje) => diaDeLembrar(d, hoje))).toEqual(['2027-01-21', '2027-01-21', '2027-01-23', '2027-02-05']);
    expect([diaDeLembrar(null, HOJE), diaDeLembrar({}, HOJE), diaDeLembrar({ lembrarEm: 3 }, HOJE)]).toEqual(['2027-01-21', '2027-01-21', '2027-01-21']);
    expect(de(aviso('regra', d), undefined, '2027-02-03')[1]).toEqual(['lembrar', 'Me lembre na sexta']);
  });

  it('pela conexão por QR Code, o aviso vai sem botão e diz onde responder; pela oficial, vai igual', () => {
    const m = { texto: 'T', botoes: [{ id: 'a' }] };
    expect(cozinhaPelaConexao(aviso('caso'), m, false)).toBe(m);
    expect(cozinhaPelaConexao(aviso('caso'), m, true)).toEqual({ texto: 'T\n\nPara responder, abra Mister › Para você, no Regem.', botoes: [] });
    expect(cozinhaPelaConexao(aviso('fora'), { texto: 'T', botoes: [] }, true)).toEqual({ texto: 'T', botoes: [] });
    expect(cozinhaPelaConexao({ tipo: 'outra' }, m, true)).toBe(m);
  });
});

it('só a regra que ainda vai valer tem um dia até quando responder', () => {
  const regra = aviso('regra', { desde: '2027-02-01' });
  expect([prazoNaCozinha(regra, '2027-01-31'), prazoNaCozinha(regra, '2027-02-01'), prazoNaCozinha(aviso('caso', { desde: '2027-02-01' }), '2027-01-19'), prazoNaCozinha(aviso('regra'))]).toEqual(['2027-02-01', null, null, null]);
});

it('cada assunto diz o que acontece sem resposta e o que dizer depois que fechou, sem afirmar o que o Regem não sabe', () => {
  const dados = { regra: { desde: '2027-02-01' }, etiqueta: { de: 5 } } as Record<string, Record<string, unknown>>;
  const ditos = ASSUNTOS.map((a) => [seNinguemResponderNaCozinha(aviso(a, dados[a])), saiuDosAvisosDaCozinha(aviso(a, dados[a]))]);
  expect(new Set(ditos.map(([, saiu]) => saiu)).size).toBe(ASSUNTOS.length - 2); // caso, surto e "volte a falar" fecham do mesmo jeito
  expect(seNinguemResponderNaCozinha(aviso('regra', dados.regra))).toBe('a regra vale a partir de 01/02 do mesmo jeito');
  expect(seNinguemResponderNaCozinha(aviso('etiqueta', dados.etiqueta))).toBe('a etiqueta continua saindo com 5 dias');
  for (const t of ditos.flat()) {
    expect(oQueNaoPodeDizer(t)).toEqual([]);
    expect(t).not.toMatch(/resolvid/i);
  }
});
