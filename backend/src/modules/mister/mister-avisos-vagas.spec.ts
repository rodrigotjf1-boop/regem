import { randomUUID } from 'node:crypto';
import type { FatoDaVaga } from '../vagas-em-ordem/vagas-para-avisar';
import { areaDoAviso } from './mister-areas';
import { ehAvisoDasVagas, esteEDaGerencia, prazoDasVagas, semRespostaDasVagas, situacoesDasVagas, TIPOS_DAS_VAGAS, vagasPodeIrA } from './mister-avisos-vagas';
import { conferirRegras, TIPOS_DE_AVISO, TIPOS_DE_CANDIDATO, type Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DAS VAGAS (CV5): quando falam, quando calam e o que dizem. O instante de cada caso vai na chamada, e o aviso "gravado" é o que a volta
// guardaria. A leitura e a volta de verdade estão em `vagas-no-mister-pg.teste-spec.ts`.

const T = randomUUID();
const LOJA = { id: 'c', nome: 'Loja Centro', fuso: 'America/Sao_Paulo' } as any;
const as = (dia: string, hora = '10:00'): Date => new Date(`${dia}T${hora}:00-03:00`);
const espera = (o: Record<string, unknown> = {}): FatoDaVaga =>
  ({ de: 'espera', tenantId: T, loja: LOJA, vaga: 'Chapa', vagaId: 'v1', dias: 3, esperam: 4, fichas: 14, prontas: 5, comEntrevista: 1, quem: ['f1', 'f2'], chamar: ['Ariel', 'Jaci', 'Rafa', 'Tai'], diasLivres: ['quarta, 14/04', 'quinta, 15/04'], livres: 4, ...o }) as any;
const escolheu = (o: Record<string, unknown> = {}): FatoDaVaga => ({ de: 'escolheu', tenantId: T, loja: LOJA, vaga: 'Chapa', conviteId: 'k1', nome: 'Ariel', quando: 'quarta, 14/04, às 15:30', dia: '2027-04-14', inicio: 1, convidou: 'g1', ...o }) as any;
const naoPode = (o: Record<string, unknown> = {}): FatoDaVaga => ({ de: 'nao_pode', tenantId: T, loja: LOJA, vaga: 'Chapa', conviteId: 'k1', nome: 'Ariel', convidou: 'g1', ...o }) as any;
/** O que a volta grava de uma situação. */
const gravado = (s: Situacao, abertoEm: Date, aberto = true): VistoDaEmpresa =>
  ({ tenantId: T, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, titulo: s.titulo, detalhe: s.detalhe, dados: { ...(s.dados as any) }, aberto, abertoEm: abertoEm.toISOString() }) as any;
const um = (f: FatoDaVaga, agora: Date, vistos: VistoDaEmpresa[] = []): Situacao | undefined => situacoesDasVagas([f], vistos, agora)[0];
const marco = (s: Situacao | undefined): string => (s?.dados as any)?.marco;

describe('gente esperando resposta', () => {
  const primeira = um(espera(), as('2027-04-12'))!;
  it('quantas, quem falta chamar pelo primeiro nome e os horários livres', () => {
    expect(primeira).toEqual({
      tenantId: T, unidadeId: 'c', tipo: 'vagas_fichas', chave: 'espera:v1:2027-04-12', titulo: '4 fichas esperam resposta na vaga de chapa, na Loja Centro',
      detalhe: 'São 14 fichas nesta vaga. 5 têm experiência e podem no horário inteiro. 1 já tem entrevista. Falta chamar Ariel, Jaci, Rafa e Tai.\n\nHá 4 horários livres de entrevista: quarta, 14/04 e quinta, 15/04.',
      dados: { de: 'espera', marco: '2027-04-12', ditos: ['f1', 'f2'], vagaId: 'v1', vaga: 'Chapa', convida: true, semResolvido: true },
    });
  });
  it('sem horário aberto ou sem ninguém para chamar, não oferece convidar, e diz o que falta', () => {
    const semHora = um(espera({ livres: 0, diasLivres: [] }), as('2027-04-12'))!;
    expect([semHora.detalhe.includes('Falta abrir horários de entrevista'), (semHora.dados as any).convida]).toEqual([true, false]);
    const ninguem = um(espera({ chamar: [], prontas: 0, comEntrevista: 0, esperam: 1, fichas: 1 }), as('2027-04-12'))!;
    expect([ninguem.titulo, ninguem.detalhe]).toEqual([
      '1 ficha espera resposta na vaga de chapa, na Loja Centro', 'É 1 ficha nesta vaga. Nenhuma tem a experiência e o horário inteiro.\n\nA ordem e o porquê de cada uma estão em Pessoas › Candidatos › Vagas abertas.',
    ]);
    expect(um(espera({ chamar: Array.from({ length: 9 }, (_, i) => `P${i}`) }), as('2027-04-12'))!.detalhe).toContain('P5 e mais 3.');
  });
  it('só fala de novo quando chega alguém de quem não falou, e nunca antes dos dias do ajuste', () => {
    const vistos = [gravado(primeira, as('2027-04-12'))];
    expect(marco(um(espera(), as('2027-04-20'), vistos))).toBe('2027-04-12'); // os mesmos: calado
    expect(marco(um(espera({ quem: ['f1', 'f9'] }), as('2027-04-14'), vistos))).toBe('2027-04-12'); // gente nova, antes dos 3 dias
    const outra = um(espera({ quem: ['f1', 'f9'] }), as('2027-04-15'), vistos)!;
    expect([outra.chave, marco(outra), (outra.dados as any).ditos]).toEqual(['espera:v1:2027-04-12', '2027-04-15', ['f1', 'f9']]);
    // De madrugada não abre nem fala de novo; o aberto continua.
    expect(um(espera(), as('2027-04-12', '02:00'))).toBeUndefined();
    expect(marco(um(espera({ quem: ['f9'] }), as('2027-04-16', '02:00'), vistos))).toBe('2027-04-12');
  });
  it('a que fechou volta só depois dos dias do ajuste, e é outro aviso; a vaga de outra empresa não conta', () => {
    const fechada = [gravado(primeira, as('2027-04-12'), false)];
    expect(um(espera(), as('2027-04-13'), fechada)).toBeUndefined();
    expect(um(espera(), as('2027-04-15'), fechada)?.chave).toBe('espera:v1:2027-04-15');
    expect(um(espera(), as('2027-04-13'), [{ ...fechada[0], tenantId: randomUUID() }])?.chave).toBe('espera:v1:2027-04-13');
  });
});

describe('a pessoa escolheu o horário, ou não pode ir', () => {
  it('uma vez por escolha; trocou o horário, é outro aviso', () => {
    const s = um(escolheu(), as('2027-04-12', '21:30'))!;
    expect(s).toMatchObject({ chave: 'escolheu:k1:1', titulo: 'Ariel escolheu o horário da entrevista: quarta, 14/04, às 15:30', detalhe: 'Vaga de chapa, na Loja Centro.', dados: { de: 'escolheu', dia: '2027-04-14', convidou: 'g1', semResolvido: true } });
    expect(marco(um(escolheu(), as('2027-04-13'), [gravado(s, as('2027-04-12', '21:30'))]))).toBe(marco(s));
    expect(um(escolheu({ inicio: 2 }), as('2027-04-12'))!.chave).toBe('escolheu:k1:2');
    // De madrugada espera as 8 horas.
    expect(um(escolheu(), as('2027-04-13', '02:00'))).toBeUndefined();
    expect(um(escolheu(), as('2027-04-13', '02:00'), [gravado(s, as('2027-04-12', '21:30'))])).toBeDefined();
  });
  it('"não posso ir" diz onde oferecer outro, e não mexe na ficha', () => {
    expect(um(naoPode(), as('2027-04-12'))).toMatchObject({ chave: 'naopode:k1', titulo: 'Ariel avisou que não pode ir à entrevista', detalhe: 'Vaga de chapa, na Loja Centro. Para oferecer outros horários, convide de novo em Pessoas › Candidatos › Vagas abertas.' });
    expect(um(naoPode({ vaga: '', convidou: null }), as('2027-04-12'))!.dados).not.toHaveProperty('convidou');
  });
});

describe('para quem vai', () => {
  it('ao presidente e à gerência; a escolha é de quem convidou, e o que espera resposta é dos dois', () => {
    const niveis = ['presidente', 'gerente', 'supervisao', 'execucao', null];
    expect(niveis.map((n) => vagasPodeIrA({ tipo: 'vagas_fichas' }, n))).toEqual([true, true, false, false, false]);
    expect(vagasPodeIrA({ tipo: 'caixa_dias' }, null)).toBe(true);
    const a = (de: string, convidou?: string): any => ({ tipo: 'vagas_fichas', dados: { de, convidou } });
    expect([esteEDaGerencia(a('escolheu', 'g1'), 'p1'), esteEDaGerencia(a('escolheu', 'p1'), 'p1'), esteEDaGerencia(a('espera'), 'p1'), esteEDaGerencia({ tipo: 'caixa_dias' }, 'p1')]).toEqual([true, false, false, false]);
  });
  it('comum, ligado de fábrica, com as outras de candidato, na área Pessoas; não é obrigatório', () => {
    expect([...TIPOS_DAS_VAGAS]).toEqual(['vagas_fichas']);
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'vagas_fichas')).toMatchObject({ grupo: 'Pessoas e ponto', padrao: { ligado: true, destinos: ['presidente', 'gerente'] }, jaFunciona: true });
    expect([areaDoAviso('vagas_fichas'), TIPOS_DE_CANDIDATO.includes('vagas_fichas'), (AVISOS_OBRIGATORIOS as readonly string[]).includes('vagas_fichas')]).toEqual(['Pessoas', true, false]);
    // Leva o nome de uma pessoa: não vai para a tela da loja nem para o KDS.
    const salva = (destinos: string[]): any => conferirRegras({ regras: [{ tipo: 'vagas_fichas', ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }] });
    expect(salva(['gerente'])).not.toHaveProperty('erro');
    for (const d of ['tela', 'kds']) expect([d, 'erro' in salva([d])]).toEqual([d, true]);
  });
  it('em "Para você": o que acontece se ninguém responder, e o dia da entrevista', () => {
    const a = (de: string): any => ({ tipo: 'vagas_fichas', dados: { de, dia: '2027-04-14' } });
    expect(semRespostaDasVagas(a('espera'))).toContain('não chama, não aprova e não recusa ninguém');
    expect([semRespostaDasVagas(a('escolheu')), semRespostaDasVagas(a('nao_pode')), semRespostaDasVagas(a('outro')), semRespostaDasVagas({ tipo: 'caixa_dias' })]).toEqual([
      'a entrevista continua marcada', 'a ficha continua na lista, esperando outro convite', 'continua aberto até alguém responder', null,
    ]);
    expect([prazoDasVagas(a('escolheu')), prazoDasVagas({ tipo: 'caixa_dias', dados: { dia: 'x' } }), ehAvisoDasVagas('candidato_quer_pessoa')]).toEqual(['2027-04-14', null, false]);
  });
});
