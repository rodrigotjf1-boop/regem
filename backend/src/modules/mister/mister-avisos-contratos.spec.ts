import { randomUUID } from 'node:crypto';
import type { AvisoParaMandar, ContratosDaEmpresa } from '../contratos-da-loja/contratos-para-avisar.service';
import { areaDoAviso } from './mister-areas';
import {
  chaveDoContrato, contratoPodeIrA, ehAvisoDoContrato, prazoDoAvisoDoContrato, semOsDoContrato, semRespostaDoContrato, situacoesDosContratos, temContratoNovo, TIPOS_DOS_CONTRATOS,
} from './mister-avisos-contratos';
import { conferirRegras, destinosAceitos, TIPOS_DE_AVISO, type Situacao } from './mister-avisos.regras';
import { DIAS_PARA_REABRIR } from './mister-canal-pausado';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';
import { AVISOS_OBRIGATORIOS } from './mister-travas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DOS CONTRATOS no Mister (CX-11): quando falam, quando calam e a quem. O que cada um diz está em `contratos-da-loja/avisos-do-contrato.spec.ts`,
// e a volta de verdade, com o banco, em `mister-avisos-contratos-pg.teste-spec.ts`.

const T = randomUUID();
const NORTE = randomUUID();
const as = (dia: string, hora = '09:05'): Date => new Date(`${dia}T${hora}:00-03:00`);
const aviso = (o: Partial<AvisoParaMandar> = {}): AvisoParaMandar => ({
  contratoId: 'k1', lojaId: NORTE, tipo: 'contrato_data', marco: 'servico:2027-03-06:perto', titulo: 'Internet da Loja Norte: a fidelidade acaba no sábado, 06/03', detalhe: 'Texto.',
  prazo: '2027-03-06', soPresidente: false, semResposta: 'a internet continua como está', fuso: 'America/Sao_Paulo', ...o,
});
const ALUGUEL = aviso({ contratoId: 'k2', tipo: 'aluguel_prazo', marco: 'aluguel:2028-06-30:18-meses', titulo: 'Aluguel: o prazo da renovação abre', soPresidente: true, prazo: '2027-06-30' });
const empresa = (...avisos: AvisoParaMandar[]): ContratosDaEmpresa => ({ tenantId: T, lidaEm: 0, avisos, papeis: [] });
const LIGADOS = new Set<string>(TIPOS_DOS_CONTRATOS);
const situacoes = (e: ContratosDaEmpresa, agora: Date, vistos: VistoDaEmpresa[] = [], ligados = LIGADOS): Situacao[] => situacoesDosContratos(e, ligados, vistos, agora, DIAS_PARA_REABRIR);
const gravado = (s: Situacao, abertoEm: Date, aberto = true): VistoDaEmpresa =>
  ({ tenantId: T, unidadeId: s.unidadeId, tipo: s.tipo, chave: s.chave, titulo: s.titulo, detalhe: s.detalhe, dados: s.dados, aberto, abertoEm: abertoEm.toISOString() }) as VistoDaEmpresa;

describe('quando os contratos falam', () => {
  it('cada um na loja do contrato, com o marco na chave, o prazo e o que acontece sem resposta', () => {
    expect(situacoes(empresa(aviso(), ALUGUEL), as('2027-03-01'))).toEqual([
      {
        tenantId: T, unidadeId: NORTE, tipo: 'contrato_data', chave: 'k1:servico:2027-03-06:perto', titulo: 'Internet da Loja Norte: a fidelidade acaba no sábado, 06/03', detalhe: 'Texto.',
        dados: { marco: 'servico:2027-03-06:perto', contratoId: 'k1', soPresidente: false, semResposta: 'a internet continua como está', semResolvido: true, prazo: '2027-03-06' },
      },
      expect.objectContaining({ tipo: 'aluguel_prazo', chave: chaveDoContrato(ALUGUEL), dados: expect.objectContaining({ soPresidente: true }) }),
    ]);
  });

  it('fora do horário da loja, espera; a hora é a da loja do contrato', () => {
    expect([situacoes(empresa(aviso()), as('2027-03-01', '08:59')), situacoes(empresa(aviso()), as('2027-03-01', '20:00'))]).toEqual([[], []]);
    expect(situacoes(empresa(aviso({ fuso: 'America/Manaus' })), as('2027-03-01', '09:30'))).toEqual([]);
    expect(situacoes(empresa(aviso({ fuso: 'America/Manaus' })), as('2027-03-01', '10:00'))).toHaveLength(1);
  });

  it('o aberto se renova a qualquer hora, sem outra mensagem; o que fechou há pouco volta calado; o de antes não se repete', () => {
    const [s] = situacoes(empresa(aviso()), as('2027-03-01'));
    const aberto = [gravado(s, as('2027-03-01'))];
    const deNoite = situacoes(empresa(aviso({ detalhe: 'Outro texto.' })), as('2027-03-02', '23:00'), aberto);
    expect([deNoite.map((x) => x.detalhe), temContratoNovo(deNoite, aberto)]).toEqual([['Outro texto.'], false]);
    const fechado = [gravado(s, as('2027-03-01'), false)];
    const volta = situacoes(empresa(aviso()), as('2027-03-03'), fechado);
    expect([volta.length, temContratoNovo(volta, fechado)]).toEqual([1, false]);
    expect(situacoes(empresa(aviso()), as('2027-03-20'), fechado)).toEqual([]);
    // O marco seguinte é outro aviso.
    const seguinte = situacoes(empresa(aviso({ marco: 'servico:2027-03-06:venceu' })), as('2027-03-08'), aberto);
    expect([seguinte.length, temContratoNovo(seguinte, aberto)]).toEqual([1, true]);
  });

  it('o tipo desligado em Avisos e relatórios não sai, e o outro continua', () => {
    expect(situacoes(empresa(aviso(), ALUGUEL), as('2027-03-01'), [], new Set(['contrato_data'])).map((s) => s.tipo)).toEqual(['contrato_data']);
  });
});

describe('a quem', () => {
  it('o presidente lê todos; o gerente, só o que não é só do presidente; os outros, nenhum', () => {
    const [internet, aluguel] = situacoes(empresa(aviso(), ALUGUEL), as('2027-03-01'));
    const seguro = { tipo: 'contrato_data', dados: { soPresidente: true } };
    const niveis = ['presidente', 'gerente', 'supervisao', 'execucao', null];
    expect(niveis.map((n) => contratoPodeIrA(internet, n))).toEqual([true, true, false, false, false]);
    for (const a of [aluguel, seguro, { tipo: 'contrato_data', dados: null }, { tipo: 'contrato_data', dados: {} }]) expect(niveis.map((n) => contratoPodeIrA(a, n))).toEqual([true, false, false, false, false]);
    expect(contratoPodeIrA({ tipo: 'caixa_dias' }, 'gerente')).toBe(true);
  });

  it('os dois nascem ligados, no grupo do dinheiro, só pelo WhatsApp, e nenhum é obrigatório', () => {
    for (const tipo of TIPOS_DOS_CONTRATOS) {
      const t = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!;
      expect([ehAvisoDoContrato(tipo), t.grupo, t.jaFunciona, t.padrao.ligado, t.padrao.destinos]).toEqual([true, 'Documentos e dinheiro', true, true, destinosAceitos(tipo)]);
      expect((AVISOS_OBRIGATORIOS as readonly string[]).includes(tipo)).toBe(false);
    }
    expect([destinosAceitos('aluguel_prazo'), destinosAceitos('contrato_data')]).toEqual([['presidente'], ['presidente', 'gerente']]);
    expect([areaDoAviso('aluguel_prazo'), areaDoAviso('contrato_data')]).toEqual(['Jurídico', 'Licenças e vistorias']);
  });

  it('a tela não guarda outro destino nem "se ninguém resolver"', () => {
    const regra = (tipo: string, destinos: string[], escalaMin: number | null = null) => conferirRegras({ regras: [{ tipo, ligado: true, destinos, escalaMin, escalaPara: escalaMin ? ['presidente'] : [], parametro: null }] }) as any;
    expect(regra('aluguel_prazo', ['presidente']).erro).toBeUndefined();
    expect(regra('contrato_data', ['presidente', 'gerente']).erro).toBeUndefined();
    expect(regra('aluguel_prazo', ['presidente', 'gerente']).erro).toMatch(/vai só pelo WhatsApp do presidente, sem/);
    expect(regra('contrato_data', ['kds']).erro).toMatch(/do presidente ou do gerente da loja/);
    expect(regra('contrato_data', ['presidente'], 30).erro).toMatch(/sem "se ninguém resolver"/);
  });

  it('no "Para você", o prazo e o que acontece sem resposta', () => {
    const [s] = situacoes(empresa(aviso()), as('2027-03-01'));
    expect([prazoDoAvisoDoContrato(s), semRespostaDoContrato(s)]).toEqual(['2027-03-06', 'a internet continua como está']);
    expect([prazoDoAvisoDoContrato({ tipo: 'contrato_data', dados: { prazo: '30/02/2027' } }), semRespostaDoContrato({ tipo: 'contrato_data' })]).toEqual([null, 'continua aberto até se resolver']);
    expect([prazoDoAvisoDoContrato({ tipo: 'caixa_dias', dados: { prazo: '2027-03-06' } }), semRespostaDoContrato({ tipo: 'caixa_dias' })]).toEqual([null, null]);
  });
});

describe('o papel que já é um contrato', () => {
  const doPapel = (papelId: string, chave: string): Situacao => ({ tenantId: T, unidadeId: NORTE, tipo: 'vencimento_dia_seguro', chave: `papel:${papelId}:${chave}`, titulo: 'x', detalhe: 'x', dados: { papelId } }) as Situacao;

  it('o aviso de Vencimentos daquele papel se cala, menos a última parcela do seguro; os outros papéis continuam', () => {
    const L = [doPapel('p1', 'prazo:2027-06-30'), doPapel('p1', 'parcela:2027-02-10'), doPapel('p2', 'validade:2027-02-10'), { ...doPapel('p1', 'x'), dados: null } as unknown as Situacao];
    expect(semOsDoContrato(L, new Set(['p1'])).map((s) => s.chave)).toEqual(['papel:p1:parcela:2027-02-10', 'papel:p2:validade:2027-02-10', 'papel:p1:x']);
    expect(semOsDoContrato(L, new Set())).toEqual(L);
  });
});
