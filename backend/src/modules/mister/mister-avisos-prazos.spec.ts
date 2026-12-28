import { DE_FABRICA, type AjustesDosPrazos } from '../prazos-pessoas/ajustes';
import { avisoDeHoje, OS_DOIS_NAO_SE_DESLIGAM } from '../prazos-pessoas/avisos-dos-prazos';
import { COM_VALORES, EQUIPE, HOJE } from '../prazos-pessoas/equipe-do-prototipo.teste-spec';
import { escreverOAviso } from '../prazos-pessoas/frases-do-aviso';
import { SEM_DETALHES } from '../prazos-pessoas/gaveta-do-prazo';
import type { AvisoDaGorjeta } from '../prazos-pessoas/gorjeta/aviso-da-gorjeta';
import { linhasDaPessoa, naOrdem } from '../prazos-pessoas/linhas-dos-prazos';
import type { AvisoParaMandar } from '../prazos-pessoas/prazos-pessoas.service';
import { areaDoAviso } from './mister-areas';
import { grupoEscritoDoTipo } from './mister-avisos-escritos';
import type { AvisoVisto } from './mister-avisos-fiscal';
import {
  botaoDepoisDosPrazos, botoesDosPrazos, ehAvisoDosPrazos, lerBotaoDosPrazos, NOVOS_POR_DIA, prazoDosPrazos, prazosPelaConexao, prazosPodeIrA, quandoVoltarNosPrazos, rotaDosPrazos,
  semRespostaNosPrazos, situacoesDosPrazos, soDaConversaNosPrazos, TIPOS_DOS_PRAZOS, type PrazosNaVolta,
} from './mister-avisos-prazos';
import { mudouDeMarco, textoDoAviso, textoDoLembrete, type Situacao } from './mister-avisos.regras';
import { parametrosDoAviso } from './mister-modelos';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DOS PRAZOS E DA GORJETA na volta do Mister (D5), só a regra: a hora, a marca, quantos por dia, quem vê e os botões. O que cada
// aviso diz está em `prazos-pessoas/frases-do-aviso.spec.ts`; a volta inteira, com o banco, em `mister-prazos-pg.spec.ts`.

const T = '11111111-1111-4111-8111-111111111111';
/** A hora certa na loja (Brasília). */
const as = (hora: string, dia = HOJE): Date => new Date(`${dia}T${hora}:00-03:00`);

/** O que a equipe do desenho tem a avisar neste dia, na ordem da tela, como o serviço entrega. */
const doDia = (hoje = HOJE, ajustes: AjustesDosPrazos = DE_FABRICA): AvisoParaMandar[] =>
  naOrdem(EQUIPE.flatMap((x) => linhasDaPessoa(x.p, { ...x.loja, hoje }, COM_VALORES))).flatMap((l) => {
    const a = avisoDeHoje(l, ajustes, hoje);
    const { p, loja } = EQUIPE.find((x) => x.p.id === l.colaboradorId)!;
    if (!a) return [];
    const escrito = escreverOAviso(l, { hoje, pessoa: p, loja: { ...loja, hoje }, convencao: null, detalhes: SEM_DETALHES, comRecado: true });
    return [{ ...a, ...escrito, hoje, fuso: null, soPresidente: false, variasLojas: true }];
  });
const de = (quem: string, hoje = HOJE, ajustes?: AjustesDosPrazos): AvisoParaMandar => doDia(hoje, ajustes).find((a) => a.colaboradorId === quem)!;

const volta = (v: Partial<PrazosNaVolta> = {}): Situacao[] =>
  situacoesDosPrazos({ tenantId: T, prazos: [], gorjeta: [], vistos: [], agora: as('12:00'), reabreDias: 4, ...v });
/** O aviso como ficou gravado. */
const visto = (s: Situacao, abertoEm = as('12:00'), aberto = true): AvisoVisto => ({
  tipo: String(s.tipo), chave: s.chave, unidadeId: s.unidadeId, titulo: s.titulo, detalhe: s.detalhe, dados: s.dados as any, abertoEm: abertoEm.toISOString(), aberto,
});
const curto = (s: Situacao): string => `${s.tipo} ${(s.dados as any).linha.replace('_', ' ')} ${(s.dados as any).marco}`;
const titulos = (b: { titulo: string }[]): string[] => b.map((x) => x.titulo);

describe('os prazos na volta', () => {
  it('das 9h às 20h da loja, e quatro novos por dia: quem acabou de ligar não recebe a casa inteira de uma vez', () => {
    expect(['08:59', '09:00', '19:59', '20:00'].map((h) => volta({ prazos: doDia(), agora: as(h) }).length)).toEqual([0, NOVOS_POR_DIA, NOVOS_POR_DIA, 0]);
    // 9h30 de Brasília são 8h30 em Manaus.
    expect(volta({ prazos: doDia().map((a) => ({ ...a, fuso: 'America/Manaus' })), agora: as('09:30') })).toEqual([]);
    const primeiros = volta({ prazos: doDia() });
    expect(primeiros.map(curto)).toEqual(['prazo_dia_seguro ferias davi 0', 'prazo_da_equipe exper ana 3', 'prazo_da_equipe ferias bruno 2', 'prazo_da_equipe rescisao igor 2']);
    // No mesmo dia, nada novo. No seguinte, os quatro que esperavam.
    const vistos = primeiros.map((s) => visto(s, as('09:00')));
    expect(volta({ prazos: doDia(), vistos }).map(curto)).toEqual(primeiros.map(curto));
    const amanha = volta({ prazos: doDia('2026-12-29'), vistos, agora: as('09:00', '2026-12-29') });
    expect(amanha.map(curto).slice(4)).toEqual([
      'prazo_da_equipe piso elisa apareceu', 'prazo_da_equipe pai otavio apareceu', 'prazo_da_equipe afasta fabio apareceu', 'prazo_da_equipe ferias elisa 90',
    ]);
  });

  it('o que vence em até dois dias, e o último dia seguro que acabou de chegar, não esperam a vez', () => {
    // A vez do dia já foi gasta com outras pessoas.
    const outros = [1, 2, 3, 4].map((n) => visto({ ...volta({ prazos: doDia() })[0], chave: `ferias:outra${n}:2027-01-29` }, as('09:00')));
    expect(volta({ prazos: doDia(), vistos: outros }).map(curto)).toEqual(['prazo_da_equipe exper ana 3', 'prazo_da_equipe ferias bruno 2', 'prazo_da_equipe rescisao igor 2']);
    // O papel do Davi já devia ter saído em 08/12: naquele dia e no seguinte, ele não esperava.
    const chegou = (dia: string): string[] => volta({ prazos: [de('davi', dia)], vistos: outros.map((v) => ({ ...v, abertoEm: as('09:00', dia).toISOString() })), agora: as('12:00', dia) }).map(curto);
    expect(['2026-12-08', '2026-12-09', '2026-12-10'].map((d) => chegou(d).length)).toEqual([1, 1, 0]);
    // A gorjeta não gasta a vez dos prazos.
    const daGorjeta = outros.map((v, i) => ({ ...v, tipo: 'gorjeta_do_mes', chave: `gorjeta:${i}:2026-11` }));
    expect(volta({ prazos: doDia(), vistos: daGorjeta })).toHaveLength(NOVOS_POR_DIA);
  });

  it('o que vai gravado: de quem é, o que dá para fazer, a marca e até quando', () => {
    const [ana] = volta({ prazos: [de('ana')] });
    expect(ana).toEqual({
      tenantId: T, unidadeId: 'centro', tipo: 'prazo_da_equipe', chave: 'exper:ana:2026-12-31', titulo: 'Loja Centro · Ana Souza: a experiência completa 45 dias na quinta, 31/12', detalhe: de('ana').detalhe,
      dados: { assunto: 'exper', linha: 'exper_ana', pessoa: 'ana', acoes: ['renovar', 'encerrar'], marco: '3', marcaEm: '2026-12-28', prazo: '2026-12-28', semResolvido: true, variasLojas: true },
    });
    // Numa loja só, e no prazo que é do presidente.
    expect(volta({ prazos: [{ ...de('ana'), variasLojas: false, soPresidente: true }] })[0].dados).toMatchObject({ soPresidente: true });
    expect(volta({ prazos: [{ ...de('ana'), variasLojas: false }] })[0].dados).not.toHaveProperty('variasLojas');
  });

  it('a marca nova manda o lembrete, só na hora; mudar o ajuste com o aviso aberto não repete', () => {
    const antes = visto(volta({ prazos: [de('ana', '2026-12-21')], agora: as('12:00', '2026-12-21') })[0], as('12:00', '2026-12-21'));
    expect(antes.dados).toMatchObject({ marco: '10', marcaEm: '2026-12-21' });
    const agora = (hora: string, a = de('ana'), v = antes): [marco: string, manda: boolean] => {
      const [s] = volta({ prazos: [a], vistos: [v], agora: as(hora) });
      return [(s.dados as any).marco, mudouDeMarco({ ...s.dados, marcoAnterior: v.dados.marco })];
    };
    expect([agora('08:59'), agora('12:00'), agora('20:00')]).toEqual([['10', false], ['3', true], ['10', false]]);
    // O ajuste virou "15 dias": a marca de 5 dias é de 26/12, e a última mensagem saiu na de 28/12. A que veio antes dela, vale.
    const com15 = de('ana', HOJE, { ...DE_FABRICA, avisoDaExperiencia: 15 });
    expect(com15.marca).toBe('5');
    expect([agora('12:00', com15, { ...antes, dados: { ...antes.dados, marco: '3', marcaEm: HOJE } }), agora('12:00', com15)]).toEqual([['3', false], ['5', true]]);
  });

  it('no último dia seguro o aviso muda de tipo; até a hora de falar, o de antes continua como estava', () => {
    const antes = visto(volta({ prazos: [de('bruno')] })[0]);
    const chegou = (hora: string): Situacao[] => volta({ prazos: [de('bruno', '2026-12-30')], vistos: [antes], agora: as(hora, '2026-12-30') });
    expect(chegou('08:30')).toEqual([expect.objectContaining({ tipo: 'prazo_da_equipe', chave: antes.chave, titulo: antes.titulo, dados: antes.dados })]);
    expect(chegou('09:00').map(curto)).toEqual(['prazo_dia_seguro ferias bruno 0']);
    expect(chegou('09:00')[0]).toMatchObject({ chave: antes.chave, titulo: 'Loja Centro · Bruno Nunes: hoje é o último dia seguro para entregar o papel do aviso de férias' });
  });

  it('o que fechou há pouco e voltou é o mesmo aviso: nem gasta a vez do dia, nem repete a marca', () => {
    const [ana] = volta({ prazos: [de('ana')] });
    const fechado = (dia: string): AvisoVisto => visto(ana, as('12:00', dia), false);
    const cheio = [1, 2, 3, 4].map((n) => visto({ ...ana, chave: `exper:outra${n}:2027-01-09` }));
    const longe = { ...de('ana'), ate: '2027-01-20' };
    // Quatro já saíram hoje: a que fechou ontem volta calada; a de cinco dias atrás é um aviso novo, e espera.
    expect(volta({ prazos: [longe], vistos: [...cheio, fechado('2026-12-27')] }).map((s) => (s.dados as any).marco)).toEqual(['3']);
    expect(volta({ prazos: [longe], vistos: [...cheio, fechado('2026-12-23')] })).toEqual([]);
  });

  it('o prazo que saiu da lista não volta: a volta fecha o aviso', () => {
    expect(volta({ vistos: [visto(volta({ prazos: [de('ana')] })[0])] })).toEqual([]);
  });
});

describe('a gorjeta do mês na volta', () => {
  const daLoja = (momento: AvisoDaGorjeta['momento']): AvisoDaGorjeta => ({
    chave: `gorjeta:centro:${momento === 'regra' ? 'regra' : '2026-11'}`, loja: 'centro', mes: '2026-11', momento, titulo: `Loja Centro: ${momento}`, detalhe: 'São R$ 8.426,40.', fuso: null,
  });
  const marco = (s: Situacao[]): unknown[] => s.map((x) => (x.dados as any).marco);

  it('sai na hora de avisar, só ao presidente, e sem gastar a vez dos prazos', () => {
    expect([volta({ gorjeta: [daLoja('pronta')], agora: as('08:59') }), volta({ gorjeta: [daLoja('pronta')], agora: as('20:00') })]).toEqual([[], []]);
    expect(volta({ gorjeta: [daLoja('pronta')] })).toEqual([{
      tenantId: T, unidadeId: 'centro', tipo: 'gorjeta_do_mes', chave: 'gorjeta:centro:2026-11', titulo: 'Loja Centro: pronta', detalhe: 'São R$ 8.426,40.',
      dados: { assunto: 'gorjeta', loja: 'centro', mes: '2026-11', momento: 'pronta', marco: 'pronta', soPresidente: true, semResolvido: true },
    }]);
    expect(volta({ prazos: doDia(), gorjeta: [daLoja('falta')] })).toHaveLength(NOVOS_POR_DIA + 1);
  });

  it('fala de novo quando a conta fica pronta, uma vez: voltar a faltar algo não repete a mensagem', () => {
    const falta = visto(volta({ gorjeta: [daLoja('falta')] })[0]);
    expect(marco(volta({ gorjeta: [daLoja('pronta')], vistos: [falta] }))).toEqual(['pronta']);
    expect(marco(volta({ gorjeta: [daLoja('pronta')], vistos: [falta], agora: as('22:00') }))).toEqual(['falta']);
    const pronta = visto(volta({ gorjeta: [daLoja('pronta')] })[0]);
    const [deNovo] = volta({ gorjeta: [daLoja('falta')], vistos: [pronta] });
    // O texto é o de agora; a marca é a da última mensagem.
    expect([deNovo.titulo, (deNovo.dados as any).momento, (deNovo.dados as any).marco]).toEqual(['Loja Centro: falta', 'falta', 'pronta']);
    // A da regra é outro aviso: confirmada a regra, ele fecha e o do mês abre.
    const regra = visto(volta({ gorjeta: [daLoja('regra')] })[0]);
    expect(volta({ gorjeta: [daLoja('pronta')], vistos: [regra] }).map((s) => s.chave)).toEqual(['gorjeta:centro:2026-11']);
  });
});

describe('quem vê e o que dá para tocar', () => {
  const aviso = (quem: string, dia = HOJE, mais: Partial<AvisoParaMandar> = {}) => {
    const [s] = volta({ prazos: [{ ...de(quem, dia), ...mais }], agora: as('12:00', dia) });
    return { ...s, id: '0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d', tipo: String(s.tipo) };
  };
  const daGorjeta = (momento: string) => ({ id: '0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d', tipo: 'gorjeta_do_mes', dados: { assunto: 'gorjeta', loja: 'centro', mes: '2026-11', momento, soPresidente: true } });

  it('a gerência vê o que a tela mostra a ela; contrato e gorjeta, só o presidente', () => {
    const vê = (a: any): boolean[] => [{ nivel: 'presidente' }, { nivel: 'gerente', unidadeId: 'centro' }, { nivel: 'gerente', unidadeId: null }].map((q) => prazosPodeIrA(a, q));
    expect(vê(aviso('bruno'))).toEqual([true, true, false]);
    expect(vê(aviso('bruno', HOJE, { variasLojas: false }))).toEqual([true, true, true]);
    expect(vê(aviso('ana', HOJE, { soPresidente: true }))).toEqual([true, false, false]);
    expect(vê(daGorjeta('pronta'))).toEqual([true, false, false]);
    // Os avisos das outras frentes não mudam por aqui.
    expect(prazosPodeIrA({ tipo: 'impressora', dados: { soPresidente: true, variasLojas: true } }, { nivel: 'gerente' })).toBe(true);
  });

  it('até três botões, na ordem da gaveta; à gerência, só o que ela pode anotar; no último dia seguro, nada de "amanhã"', () => {
    expect(titulos(botoesDosPrazos(aviso('ana'), 'presidente'))).toEqual(['Renovar', 'Encerrar no dia', 'Me lembra amanhã']);
    expect(titulos(botoesDosPrazos(aviso('bruno'), 'presidente'))).toEqual(['Ver os dias', 'Ver na tela', 'Me lembra amanhã']);
    expect(titulos(botoesDosPrazos(aviso('igor'), 'presidente'))).toEqual(['Cobrar o contador', 'Já paguei', 'Me lembra amanhã']);
    expect(titulos(botoesDosPrazos(aviso('igor'), 'gerente'))).toEqual(['Exame feito', 'Papéis entregues', 'Me lembra amanhã']);
    expect(titulos(botoesDosPrazos(aviso('igor', '2026-12-30'), 'presidente'))).toEqual(['Cobrar o contador', 'Já paguei', 'Ver na tela']);
    expect(titulos(botoesDosPrazos(aviso('fabio'), 'gerente'))).toEqual(['Ver na tela', 'Me lembra amanhã']);
    expect(botoesDosPrazos(aviso('ana', HOJE, { soPresidente: true }), 'gerente')).toEqual([]);
    expect(titulos(botoesDosPrazos(daGorjeta('pronta'), 'presidente'))).toEqual(['Fechar com o PIN', 'Ver as partes', 'Me lembra amanhã']);
    expect(titulos(botoesDosPrazos(daGorjeta('falta'), 'presidente'))).toEqual(['Ver na tela', 'Me lembra amanhã']);
    expect([botoesDosPrazos(daGorjeta('pronta'), 'gerente'), botoesDosPrazos({ id: 'x', tipo: 'boleto_vencendo' }, 'presidente')]).toEqual([[], []]);
  });

  it('todo botão cabe no WhatsApp e volta como saiu', () => {
    const dias = ['2026-12-08', '2026-12-18', '2026-12-21', HOJE, '2026-12-30', '2027-01-04', '2027-01-12', '2027-03-11'];
    const todos = dias.flatMap((d) => volta({ prazos: doDia(d), agora: as('12:00', d) })).map((s) => ({ ...s, tipo: String(s.tipo), id: '0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d' }));
    expect(todos.length).toBeGreaterThan(15);
    for (const a of [...todos, daGorjeta('regra'), daGorjeta('pronta')])
      for (const nivel of ['presidente', 'gerente']) {
        const botoes = botoesDosPrazos(a, nivel);
        expect(botoes.length).toBeLessThanOrEqual(3);
        for (const b of botoes) {
          expect([...b.titulo].length).toBeLessThanOrEqual(20);
          expect(lerBotaoDosPrazos(b.id)).toEqual({ acao: b.id.split(':')[1], aviso: a.id, linha: null });
        }
      }
    for (const id of ['prz:apagar:0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d', 'prz:renovar:1', 'gov:ver:0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d', 'prz:adiar:0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d'])
      expect(lerBotaoDosPrazos(id)).toBeNull();
  });

  it('o botão que vai junto do "Feito" leva a linha, e não um aviso', () => {
    const linha = 'papel_0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d';
    const b = botaoDepoisDosPrazos('recado_ferias', linha);
    expect(b.titulo).toBe('Avisar o contador');
    expect(lerBotaoDosPrazos(b.id)).toEqual({ acao: 'recado_ferias', aviso: null, linha });
    expect(lerBotaoDosPrazos(botaoDepoisDosPrazos('recado_renovacao', linha).id)).toMatchObject({ acao: 'recado_renovacao', aviso: null });
    expect(lerBotaoDosPrazos('prz:recado_ferias:outra_0c9d3f9e-58a5-4a5e-9f0e-6c1f1a2b3c4d')).toBeNull();
  });

  it('pela conexão por QR Code vai sem botão, com o lugar de responder; "Me lembra amanhã" é só da conversa', () => {
    const a = aviso('ana');
    const m = { texto: 'A experiência acaba.', botoes: botoesDosPrazos(a, 'presidente') };
    expect(prazosPelaConexao(a, m, false)).toBe(m);
    expect(prazosPelaConexao(a, m, true)).toEqual({ texto: expect.stringMatching(/^A experiência acaba\.\n\n.+Mister › Para você/), botoes: [] });
    expect(prazosPelaConexao({ tipo: 'impressora' }, m, true)).toBe(m);
    expect(m.botoes.map((b) => soDaConversaNosPrazos(b.id))).toEqual([false, false, true]);
    expect(quandoVoltarNosPrazos('2026-12-31')).toEqual({ dia: '2027-01-01', hhmm: '09:30' });
  });
});

describe('o que se lê no aviso e em Mister › Para você', () => {
  const dados = (d: object, tipo = 'prazo_da_equipe') => ({ tipo, dados: d });

  it('a mensagem, o lembrete e o modelo da Meta', () => {
    const [ana] = volta({ prazos: [de('ana')] });
    expect(textoDoAviso(ana)).toMatch(/^📅 Loja Centro · Ana Souza: a experiência completa 45 dias na quinta, 31\/12\.\n\n/);
    expect(textoDoLembrete(ana)).toMatch(/^🔔 Lembrete: Loja Centro · Ana Souza: a experiência completa 45 dias na quinta, 31\/12\.\n\n/);
    // O último dia seguro é alerta.
    expect(textoDoAviso(volta({ prazos: [de('davi')] })[0])).toMatch(/^⚠️ Loja Norte · Davi Rocha: /);
    // Fora das 24 horas, o modelo tem dois lugares: a loja e o quê.
    expect(parametrosDoAviso(ana.titulo, 'Burger da Praça')).toEqual(['Loja Centro', 'Ana Souza: a experiência completa 45 dias na quinta, 31/12']);
  });

  it('até quando faz diferença, o que acontece sem resposta e onde a tela abre', () => {
    const [ana] = volta({ prazos: [de('ana')] });
    expect([prazoDosPrazos(ana), prazoDosPrazos({ tipo: 'boleto_vencendo', dados: { prazo: '2027-01-01' } })]).toEqual(['2026-12-28', null]);
    expect(semRespostaNosPrazos(ana)).toBe('vira contrato normal no dia seguinte');
    expect(semRespostaNosPrazos(dados({ assunto: 'exper', acoes: ['segue', 'encerrar'] }))).toBe('segue até o 90º dia, como o contrato já diz');
    expect(semRespostaNosPrazos(dados({ assunto: 'exper', acoes: ['renovou_a_tempo', 'virou_normal'] }))).toBe('fica valendo como contrato normal, sem prazo');
    expect(semRespostaNosPrazos(dados({ assunto: 'exper', acoes: [] }))).toBe('sem registrar o desligamento, o contrato vira normal');
    for (const assunto of ['ferias', 'papel', 'pagar', 'rescisao', 'afasta', 'pai', 'piso', 'base']) expect(semRespostaNosPrazos(dados({ assunto }))).not.toMatch(/continua aberto/);
    for (const momento of ['regra', 'falta', 'pronta']) expect(semRespostaNosPrazos(dados({ assunto: 'gorjeta', momento }, 'gorjeta_do_mes'))).toMatch(/^(eu continuo só somando|o mês continua aberto)/);
    expect(semRespostaNosPrazos({ tipo: 'boleto_vencendo' })).toBeNull();
    expect([rotaDosPrazos(ana.dados as any), rotaDosPrazos({ assunto: 'gorjeta', loja: 'centro', mes: '2026-11' }), rotaDosPrazos(null)]).toEqual([
      '/prazos-pessoas?abrir=exper_ana', '/prazos-pessoas?parte=gorjeta&loja=centro&mes=2026-11', '/prazos-pessoas',
    ]);
  });

  it('o último dia seguro só não se desliga com o sim do dono; e nenhum dos três é escrito pela IA', () => {
    // DP-15: a troca é uma linha em cada lugar, e as duas andam juntas.
    expect(ehAvisoObrigatorio('prazo_dia_seguro')).toBe(OS_DOIS_NAO_SE_DESLIGAM);
    expect([ehAvisoObrigatorio('prazo_da_equipe'), ehAvisoObrigatorio('gorjeta_do_mes')]).toEqual([false, false]);
    expect(TIPOS_DOS_PRAZOS.map((t) => [ehAvisoDosPrazos(t), grupoEscritoDoTipo(t), areaDoAviso(t)])).toEqual(TIPOS_DOS_PRAZOS.map(() => [true, null, 'Pessoas']));
    expect(ehAvisoDosPrazos('saude_lembrete')).toBe(false);
  });
});
