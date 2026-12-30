import { randomUUID } from 'node:crypto';
import type { CaixaDaEmpresa } from '../caixa-90-dias/caixa-para-avisar.service';
import { areaDoAviso } from './mister-areas';
import {
  caixaPodeIrA, ehAvisoDoCaixa, ONDE_FICA_O_CAIXA, ONDE_FICA_O_CUSTO, prazoDoAvisoDoCaixa, semRespostaDoCaixa, situacoesDoCaixa, temMensagemNova, TIPOS_DO_CAIXA,
} from './mister-avisos-caixa';
import { grupoEscritoDoTipo } from './mister-avisos-escritos';
import { conferirRegras, destinosAceitos, TIPOS_DE_AVISO, type Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO CAIXA (CX-5): quando falam, quando calam e o que dizem. O instante de cada caso vai na chamada, e o aviso "gravado" é o que a volta
// guardaria. A leitura e a volta de verdade estão em `mister-avisos-caixa-pg.spec.ts`.

const T = randomUUID();
const as = (dia: string, hora = '09:05'): Date => new Date(`${dia}T${hora}:00-03:00`);
type Aperto = NonNullable<NonNullable<CaixaDaEmpresa['conta']>['aperto']>;
const CARNAVAL: Aperto = {
  desde: '2027-02-09', dia: '2027-02-09', faltaCentavos: 518_100, avisa: true,
  motivo: 'É a terça de Carnaval. O banco não abre na segunda nem na terça, e o cartão só cai na quarta.',
  saida: 'O mais barato é pagar Carne na quinta. Não custa nada, e o caixa não fica mais negativo.',
};
const empresa = (o: Partial<CaixaDaEmpresa> & { aperto?: Partial<Aperto> | null } = {}): CaixaDaEmpresa => {
  const { aperto, ...mais } = o;
  return {
    tenantId: T, fuso: 'America/Sao_Paulo', lidaEm: 0, avisarAntes: 10, juro: null, registrato: null,
    conta: { aperto: aperto === null ? null : { ...CARNAVAL, ...aperto }, saldo: 'pelo extrato de sexta, 29/01' }, ...mais,
  };
};
/** O que a volta grava de uma situação. */
const gravado = (s: Situacao, abertoEm: Date, aberto = true): VistoDaEmpresa =>
  ({ tenantId: T, unidadeId: null, tipo: s.tipo, chave: s.chave, titulo: s.titulo, detalhe: s.detalhe, dados: { ...(s.dados as any) }, aberto, abertoEm: abertoEm.toISOString() });
const situacoes = (e: CaixaDaEmpresa, agora: Date, vistos: VistoDaEmpresa[] = []): Situacao[] => situacoesDoCaixa(e, vistos, agora, DIAS_PARA_REABRIR);
const marco = (s: Situacao | undefined): string => (s?.dados as any)?.marco;

describe('o aperto que vem', () => {
  const [primeira] = situacoes(empresa(), as('2027-01-30'));

  it('dez dias antes, com o dia, o motivo, a saída mais barata e de onde vem a previsão; o título não leva valor', () => {
    expect(primeira).toEqual({
      tenantId: T, unidadeId: null, tipo: 'caixa_dias', chave: 'aperto:2027-02-09', titulo: 'Vai faltar dinheiro no caixa na terça, 09/02',
      detalhe: [
        'Na terça, 09/02, vão faltar R$ 5.181,00 no caixa. É a terça de Carnaval. O banco não abre na segunda nem na terça, e o cartão só cai na quarta.',
        'O mais barato é pagar Carne na quinta. Não custa nada, e o caixa não fica mais negativo.',
        `É previsão, pelo extrato de sexta, 29/01 e pela média do que entrou nas últimas semanas. A conta inteira está em ${ONDE_FICA_O_CAIXA}.`,
      ].join('\n\n'),
      dados: {
        marco: 'dito:2027-01-30', assunto: 'aperto', prazo: '2027-02-09', dia: '2027-02-09', ditaEm: '2027-01-30', ditoDia: '2027-02-09', ditaFalta: 518_100, ditaDesde: '2027-02-09',
        soPresidente: true, semResolvido: true,
      },
    });
    expect(primeira.titulo).not.toContain('R$');
  });

  it('antes dos dias combinados, de noite, ou com a falta menor que a combinada, nada', () => {
    expect(situacoes(empresa(), as('2027-01-29'))).toEqual([]);
    expect(situacoes(empresa({ avisarAntes: 15 }), as('2027-01-29'))).toHaveLength(1);
    expect([situacoes(empresa(), as('2027-01-30', '08:59')), situacoes(empresa(), as('2027-01-30', '20:00'))]).toEqual([[], []]);
    expect(situacoes(empresa({ aperto: { avisa: false, faltaCentavos: 90_000 } }), as('2027-01-30'))).toEqual([]);
    expect(situacoes(empresa({ aperto: null }), as('2027-01-30'))).toEqual([]);
  });

  it('a hora é a da loja', () => {
    expect(situacoes(empresa({ fuso: 'America/Manaus' }), as('2027-01-30', '09:30'))).toEqual([]);
    expect(situacoes(empresa({ fuso: 'America/Manaus' }), as('2027-01-30', '10:00'))).toHaveLength(1);
  });

  it('a falta que começa antes do dia mais baixo é dita, e o prazo é o começo', () => {
    const [s] = situacoes(empresa({ aperto: { desde: '2027-02-05' } }), as('2027-01-30'));
    expect(s.detalhe).toContain('e o cartão só cai na quarta. A falta começa na sexta, 05/02.');
    expect([prazoDoAvisoDoCaixa(s), semRespostaDoCaixa(s)]).toEqual(['2027-02-05', 'o dinheiro pode faltar a partir de sexta, 05/02']);
  });

  it('no próprio dia, diz "hoje"; sem saída para propor, a mensagem não inventa', () => {
    const [s] = situacoes(empresa({ aperto: { saida: null } }), as('2027-02-09'));
    expect([s.titulo, s.detalhe.split('\n\n').length]).toEqual(['Vai faltar dinheiro no caixa hoje', 2]);
    expect(s.detalhe).toMatch(/^Hoje, vão faltar R\$ 5\.181,00 no caixa\./);
  });

  it('aberto, o texto acompanha a conta sem outra mensagem; piorou, fala outra vez, e nunca duas no mesmo dia', () => {
    const vistos = [gravado(primeira, as('2027-01-30'))];
    const [menor] = situacoes(empresa({ aperto: { faltaCentavos: 90_000, avisa: false } }), as('2027-01-31'), vistos);
    expect([marco(menor), menor.detalhe.includes('R$ 900,00'), menor.chave]).toEqual(['dito:2027-01-30', true, 'aperto:2027-02-09']);
    // Menos de 10% a mais não é outra notícia.
    expect(marco(situacoes(empresa({ aperto: { faltaCentavos: 569_900 } }), as('2027-01-31'), vistos)[0])).toBe('dito:2027-01-30');
    const pior = empresa({ aperto: { faltaCentavos: 800_000 } });
    expect(marco(situacoes(pior, as('2027-01-30', '15:00'), vistos)[0])).toBe('dito:2027-01-30');
    expect(marco(situacoes(pior, as('2027-01-31', '22:00'), vistos)[0])).toBe('dito:2027-01-30');
    const [s] = situacoes(pior, as('2027-01-31'), vistos);
    expect([marco(s), s.detalhe.split('\n\n')[1]]).toEqual(['dito:2027-01-31', 'Piorou desde o último aviso: eram R$ 5.181,00, na terça, 09/02.']);
    // No dia seguinte, o mesmo valor não repete, e o texto continua dizendo de quanto era.
    const [depois] = situacoes(pior, as('2027-02-01'), [gravado(s, as('2027-01-30'))]);
    expect([marco(depois), depois.detalhe]).toEqual(['dito:2027-01-31', s.detalhe]);
  });

  it('o dia mudou: a que começa antes fala outra vez, com o dia que o aviso tinha dito', () => {
    const vistos = [gravado(primeira, as('2027-01-30'))];
    const cedo = empresa({ aperto: { desde: '2027-02-05', dia: '2027-02-05' } });
    const [s] = situacoes(cedo, as('2027-01-31'), vistos);
    expect([s.chave, marco(s), s.titulo]).toEqual(['aperto:2027-02-09', 'dito:2027-01-31', 'Vai faltar dinheiro no caixa na sexta, 05/02']);
    expect(s.detalhe).toContain('eram R$ 5.181,00, na terça, 09/02.');
  });

  it('some da conta, fecha; volta em poucos dias, é o mesmo, sem mensagem; muito depois, é outro', () => {
    const fechado = [gravado(primeira, as('2027-01-30'), false)];
    const [volta] = situacoes(empresa(), as('2027-02-02'), fechado);
    expect([volta.chave, marco(volta), temMensagemNova([volta], fechado)]).toEqual(['aperto:2027-02-09', 'dito:2027-01-30', false]);
    const [outro] = situacoes(empresa(), as('2027-02-04'), fechado);
    expect([marco(outro), temMensagemNova([outro], fechado)]).toEqual(['dito:2027-02-04', true]);
  });

  it('o aperto de março, com o do Carnaval fechado no mesmo dia, espera o dia seguinte', () => {
    const marcoQueVem = empresa({ aperto: { desde: '2027-02-15', dia: '2027-02-15' }, avisarAntes: 15 });
    const [s0] = situacoes(empresa({ avisarAntes: 15 }), as('2027-02-05'));
    const vistos = [gravado(s0, as('2027-02-05'))];
    expect(situacoes(marcoQueVem, as('2027-02-05', '16:00'), vistos)).toEqual([]);
    expect(situacoes(marcoQueVem, as('2027-02-06'), vistos).map((s) => s.chave)).toEqual(['aperto:2027-02-15']);
  });

  it('sem o saldo ou a folha, o Regem não sabe se passou: o aberto fica como está até o dia dele, e nenhum novo se abre', () => {
    const semConta = empresa({ conta: null });
    const vistos = [gravado(primeira, as('2027-01-30'))];
    expect(situacoes(semConta, as('2027-01-31'))).toEqual([]);
    expect(situacoes(semConta, as('2027-02-09'), vistos)).toEqual([{ ...primeira }]);
    expect(situacoes(semConta, as('2027-02-10'), vistos)).toEqual([]);
  });
});

describe('o juro do limite e o Registrato', () => {
  const juro = { mes: '2026-12', centavos: 4_180, dias: 3 };
  it('o juro fala uma vez por mês, com o valor só no texto', () => {
    const e = empresa({ aperto: null, juro });
    const [s] = situacoes(e, as('2027-01-04'));
    expect([s.chave, s.titulo, s.detalhe]).toEqual([
      'juro:2026-12', 'O banco cobrou juro do limite da conta em dezembro',
      `R$ 41,80 em dezembro, em 3 dias.\n\nMudar a data de uma conta costuma custar menos do que usar o limite. O preço de cada jeito de pegar dinheiro está em ${ONDE_FICA_O_CUSTO}.`,
    ]);
    expect(situacoes(e, as('2027-01-04', '21:00'))).toEqual([]);
    // Aberto, segue sem outra mensagem, também de noite; fechado há tempo, não volta a falar do mesmo mês.
    expect(temMensagemNova(situacoes({ ...e, juro: { ...juro, centavos: 5_000 } }, as('2027-01-20', '21:00'), [gravado(s, as('2027-01-04'))]), [gravado(s, as('2027-01-04'))])).toBe(false);
    expect(situacoes(e, as('2027-01-20'), [gravado(s, as('2027-01-04'), false)])).toEqual([]);
    expect(situacoes({ ...e, juro: { ...juro, mes: '2027-01' } }, as('2027-01-20'), [gravado(s, as('2027-01-04'))]).map((x) => x.chave)).toEqual(['juro:2027-01']);
    expect(semRespostaDoCaixa(s)).toBe('o banco continua cobrando enquanto a conta ficar no vermelho');
  });
  it('o Registrato fala no dia dele, e fecha quando a pessoa olha', () => {
    const e = empresa({ aperto: null, registrato: '2027-03-01' });
    expect(situacoes(e, as('2027-02-28'))).toEqual([]);
    const [s] = situacoes(e, as('2027-03-01'));
    expect([s.chave, s.titulo]).toEqual(['registrato:2027-03-01', 'Está na hora de olhar o Registrato']);
    expect(s.detalhe).toContain('Quem entra nele é você, com a conta gov.br: eu só lembro.');
    expect(situacoes(empresa({ aperto: null, registrato: '2027-06-02' }), as('2027-03-02'), [gravado(s, as('2027-03-01'))])).toEqual([]);
    expect(semRespostaDoCaixa(s)).toBe('um empréstimo no nome da empresa pode passar sem ninguém ver');
  });
});

describe('em Mister › Avisos e relatórios', () => {
  it('um aviso só, ligado e comum, na área Financeiro, com texto fixo; não é obrigatório', () => {
    expect([...TIPOS_DO_CAIXA]).toEqual(['caixa_dias']);
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'caixa_dias')).toMatchObject({
      grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true,
    });
    expect([areaDoAviso('caixa_dias'), destinosAceitos('caixa_dias'), grupoEscritoDoTipo('caixa_dias')]).toEqual(['Financeiro', ['presidente'], null]);
    // Aviso obrigatório novo só com o sim escrito do dono.
    expect((AVISOS_OBRIGATORIOS as readonly string[]).includes('caixa_dias')).toBe(false);
  });
  it('só o presidente recebe, e não há a quem mais subir', () => {
    const salva = (x: object = {}): any => conferirRegras({ regras: [{ tipo: 'caixa_dias', ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, ...x }] });
    expect(salva()).toEqual([{ tipo: 'caixa_dias', regra: expect.objectContaining({ ligado: true, destinos: ['presidente'] }) }]);
    expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
    for (const x of [{ destinos: ['presidente', 'gerente'] }, { destinos: ['tela'] }, { destinos: ['kds'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
      expect(salva(x).erro).toContain('vai só pelo WhatsApp do presidente, sem "se ninguém resolver".');
    expect(['presidente', 'gerente', 'supervisao', null].map((n) => caixaPodeIrA({ tipo: 'caixa_dias' }, n))).toEqual([true, false, false, false]);
    expect([caixaPodeIrA({ tipo: 'conta_vence' }, 'gerente'), ehAvisoDoCaixa('obrigacao_caixa'), semRespostaDoCaixa({ tipo: 'obrigacao_caixa' }), prazoDoAvisoDoCaixa({ tipo: 'conta_vence', dados: { prazo: '2027-02-09' } })])
      .toEqual([true, false, null, null]);
  });
});
