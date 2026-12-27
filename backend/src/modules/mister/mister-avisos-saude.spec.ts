import { avisosDaSaude, type AvisoDaSaude } from '../saude-trabalho/avisos-da-saude';
import { doDesenho, HOJE_DO_DESENHO, lida } from '../saude-trabalho/equipe-do-desenho.teste-spec';
import { AJUSTES_DE_FABRICA } from '../saude-trabalho/regras-da-saude';
import { grupoEscritoDoTipo } from './mister-avisos-escritos';
import { ehAvisoDaSaude, naHoraDeAvisar, prazoDoAvisoDaSaude, saudePodeIrA, semRespostaNaSaude, situacaoDaSaude } from './mister-avisos-saude';
import { mudouDeMarco, textoDoAviso, textoDoLembrete, type Situacao } from './mister-avisos.regras';
import { parametrosDoAviso } from './mister-modelos';
import { ehAvisoObrigatorio } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DA SAÚDE E SEGURANÇA na volta do Mister (SS1), só a regra: a hora, a marca e quem pode ver. O que ele diz de cada pessoa está em
// `saude-trabalho/avisos-da-saude.spec.ts`; a volta inteira, com o banco, em `saude-trabalho/avisos-pg.teste-spec.ts`.

const T = '11111111-1111-4111-8111-111111111111';
/** A hora certa na loja (Brasília). */
const as = (hora: string, dia = HOJE_DO_DESENHO): Date => new Date(`${dia}T${hora}:00-03:00`);
const NA_HORA = as('12:00');

/** O Nilo do desenho: o exame de rotina dele vence em 10/03, e a marca de 15 dias chegou hoje. */
const [doNilo] = avisosDaSaude({ ajustes: { ...AJUSTES_DE_FABRICA, lembrar: true }, pessoas: [lida(doDesenho('nilo'))], sairam: [] }, null);
const [daAna] = avisosDaSaude({ ajustes: { ...AJUSTES_DE_FABRICA, lembrar: true }, pessoas: [lida(doDesenho('ana'))], sairam: [] }, null);
/** `foi`: a marca e os dias que faltavam na última mensagem do aviso aberto. */
const situacao = (a: Partial<AvisoDaSaude> = {}, foi?: [marco: string, faltavam: number], agora = NA_HORA): Situacao | null =>
  situacaoDaSaude(T, { ...doNilo, ...a }, foi && { dados: { marco: foi[0], faltavam: foi[1] } }, agora);
const marca = (s: Situacao | null): [string, number] => [(s!.dados as any).marco, (s!.dados as any).faltavam];

describe('a hora de avisar', () => {
  it('das 9h às 20h, no relógio da loja', () => {
    expect(['00:30', '08:59', '09:00', '19:59', '20:00', '23:30'].map((h) => naHoraDeAvisar(as(h), null))).toEqual([false, false, true, true, false, false]);
    // 9h30 de Brasília são 8h30 em Manaus.
    expect([naHoraDeAvisar(as('09:30'), 'America/Manaus'), naHoraDeAvisar(as('10:00'), 'America/Manaus'), naHoraDeAvisar(as('20:30'), 'America/Manaus')]).toEqual([false, true, true]);
  });
});

describe('o aviso na volta', () => {
  it('o novo abre com a loja, a pessoa e a data; fora da hora, ou com o horário já pedido à clínica, ele espera', () => {
    expect(situacao()).toEqual({
      tenantId: T, unidadeId: 'centro', tipo: 'saude_lembrete', chave: 'nilo:centro:2027-03-10', titulo: 'Loja Centro · Nilo: o exame vence na quarta, 10/03', detalhe: doNilo.detalhe,
      dados: { marco: '15', pessoaId: 'nilo', dia: '2027-03-10', faltavam: 15, semResolvido: true },
    });
    expect([situacao({}, undefined, as('08:59')), situacao({}, undefined, as('20:00')), situacao({ esperaAClinica: true })]).toEqual([null, null, null]);
    expect(situacao({ soPresidente: true })!.dados).toMatchObject({ soPresidente: true });
  });

  it('o que está aberto continua aberto, com o texto de hoje; a marca só anda na hora, e com o horário pedido à clínica fica parada', () => {
    const deAntes: [string, number] = ['45', 40];
    const casos: Array<[hora: string, espera: boolean]> = [['12:00', false], ['09:00', false], ['08:59', false], ['20:00', false], ['12:00', true]];
    expect(casos.map(([hora, espera]) => marca(situacao({ esperaAClinica: espera }, deAntes, as(hora))))).toEqual([['15', 15], ['15', 15], deAntes, deAntes, deAntes]);
    expect(situacao({ titulo: 'Loja Centro · Nilo: o exame venceu na quarta, 10/03' }, ['3', 3], as('23:00'))!.titulo).toContain('venceu');
    // O aviso gravado sem marca (não deveria existir) ganha a de agora, sem ficar preso.
    expect(marca(situacaoDaSaude(T, doNilo, { dados: {} }, NA_HORA))).toEqual(['15', 15]);
  });

  it('só a marca mais perto da data do que a última mensagem manda outra: mudar "Avisar antes" não repete', () => {
    // Faltam 15 dias. O que muda é a marca que o ajuste de agora diz, e quando saiu a última mensagem.
    const manda = (marco: string, foi: [string, number]): boolean => mudouDeMarco({ ...(situacao({ marco }, foi)!.dados as object), marcoAnterior: foi[0] });
    // O caminho de sempre: a de 45 dias, e agora a de 15; depois dela, nada até a próxima.
    expect([manda('15', ['45', 45]), manda('15', ['15', 15])]).toEqual([true, false]);
    // Saiu hoje pela de 30 do ajuste "30 e 7", que virou "45, 15 e 3": já se sabe o que a de 15 diria. Se saiu há 10 dias, ela vale.
    expect([manda('15', ['30', 15]), manda('15', ['30', 25])]).toEqual([false, true]);
    // Ao contrário: já se soube faltando 3, e a marca de agora é a de 7. O que já venceu fica na última, e não repete.
    expect([manda('7', ['3', 3]), manda('3', ['3', -8]), manda('7', ['3', -8])]).toEqual([false, false, false]);
  });

  it('a peça para trocar avisa uma vez, e não tem prazo', () => {
    const s = situacaoDaSaude(T, daAna, undefined, NA_HORA)!;
    expect(s).toMatchObject({ chave: 'ana:centro:trocar:2027-02-20', titulo: 'Loja Centro · Ana: falta trocar luva de aço, desde sábado, 20/02' });
    expect(s.dados).toEqual({ marco: 'trocar', pessoaId: 'ana', semResolvido: true });
    expect(situacaoDaSaude(T, daAna, s, NA_HORA)!.dados).toEqual(s.dados);
  });
});

describe('quem vê e o que se lê', () => {
  it('o exame de quem é gerente vai só ao presidente; os outros avisos do Mister não mudam', () => {
    const [de, dela] = [situacao()!, situacao({ soPresidente: true })!];
    expect(['presidente', 'gerente', 'supervisao', null].map((n) => [saudePodeIrA(de, n), saudePodeIrA(dela, n)])).toEqual([[true, true], [true, false], [true, false], [true, false]]);
    expect(saudePodeIrA({ tipo: 'impressora', dados: { soPresidente: true } }, 'gerente')).toBe(true);
  });

  it('até quando faz diferença, e o que acontece se ninguém responder', () => {
    const daPeca = situacaoDaSaude(T, daAna, undefined, NA_HORA)!;
    expect([prazoDoAvisoDaSaude(situacao()!), prazoDoAvisoDaSaude(daPeca), prazoDoAvisoDaSaude({ tipo: 'saude_lembrete', dados: { dia: 'amanhã' } })]).toEqual(['2027-03-10', null, null]);
    expect(semRespostaNaSaude(situacao()!)).toBe('nada é marcado sozinho, e o aviso continua aberto até a data nova ser anotada');
    expect(semRespostaNaSaude(daPeca)).toBe('nada é marcado sozinho, e o aviso continua aberto até a entrega nova ser anotada');
    expect(semRespostaNaSaude({ tipo: 'boleto_vencendo' })).toBeNull();
  });

  it('a mensagem, o lembrete e o modelo da Meta', () => {
    const s = situacao()!;
    const marque = 'Marque na clínica, ou anote o dia se já foi feito, em Pessoas › Saúde e segurança.';
    expect(textoDoAviso(s)).toBe(`📅 Loja Centro · Nilo: o exame vence na quarta, 10/03.\n\nFaltam 15 dias.\n\n${marque}`);
    expect(textoDoLembrete(s)).toBe(`🔔 Lembrete: Loja Centro · Nilo: o exame vence na quarta, 10/03.\n\nFaltam 15 dias.\n\n${marque}`);
    // Fora das 24 horas, o modelo tem dois lugares: a loja e o quê.
    expect(parametrosDoAviso(s.titulo, 'Burger da Praça')).toEqual(['Loja Centro', 'Nilo: o exame vence na quarta, 10/03']);
  });

  it('não é obrigatório, e a IA nunca o escreve', () => {
    expect([ehAvisoDaSaude('saude_lembrete'), ehAvisoDaSaude('det_semanal'), ehAvisoObrigatorio('saude_lembrete'), grupoEscritoDoTipo('saude_lembrete')]).toEqual([true, false, false, null]);
  });
});
