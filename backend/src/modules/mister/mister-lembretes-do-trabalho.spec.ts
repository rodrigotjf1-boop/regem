import { TIPOS_DE_AVISO, textoDoAviso } from './mister-avisos.regras';
import { grupoEscritoDoTipo } from './mister-avisos-escritos';
import { marcoDoConsignado, prazoDoRepasse, semanaDoDet, situacaoDoConsignado, situacaoDoDet } from './mister-lembretes-do-trabalho';

// C6 do AG0: a caixa do fiscal do trabalho (DET) toda segunda e o repasse do consignado nos dias 10, 15 e 18. A hora é a da loja
// (São Paulo, UTC−3): 09:00 da loja = 12:00Z.
const em = (isoLocal: string) => new Date(`${isoLocal}-03:00`);

describe('os lembretes do trabalho — o DET da semana', () => {
  it('abre na segunda às 9h da loja, nunca antes', () => {
    expect(semanaDoDet(em('2026-12-14T08:59:00'))).toBeNull();
    expect(semanaDoDet(em('2026-12-14T09:00:00'))).toBe('2026-12-14');
  });

  it('segue na terça (a segunda sem a rodada ainda avisa) e sai na quarta às 9h', () => {
    expect(semanaDoDet(em('2026-12-15T22:00:00'))).toBe('2026-12-14');
    expect(semanaDoDet(em('2026-12-16T08:59:00'))).toBe('2026-12-14');
    expect(semanaDoDet(em('2026-12-16T09:00:00'))).toBeNull();
    expect(semanaDoDet(em('2026-12-19T12:00:00'))).toBeNull();
    expect(semanaDoDet(em('2026-12-20T12:00:00'))).toBeNull();
  });

  it('um aviso por semana: a chave é a segunda-feira; texto sem link e sem dado de pessoa', () => {
    const s = situacaoDoDet('t1', '2026-12-14');
    expect(s).toMatchObject({ tipo: 'det_semanal', chave: 'det:2026-12-14', unidadeId: null, dados: { semana: '2026-12-14' } });
    expect(s.detalhe).toContain('vale como lido em 15 dias');
    expect(`${s.titulo} ${s.detalhe}`).not.toMatch(/https?:|www\.|\.gov\.br/);
    expect(textoDoAviso(s)).toMatch(/^📬 Olhe a caixa do fiscal do trabalho \(DET\)\./);
  });
});

describe('os lembretes do trabalho — o repasse do consignado', () => {
  it('o prazo é o dia 20, ou o dia útil antes dele (fim de semana e feriado nacional)', () => {
    expect(prazoDoRepasse('2027-01')).toBe('2027-01-20'); // quarta
    expect(prazoDoRepasse('2026-12')).toBe('2026-12-18'); // 20 = domingo
    expect(prazoDoRepasse('2027-03')).toBe('2027-03-19'); // 20 = sábado
    expect(prazoDoRepasse('2026-11')).toBe('2026-11-19'); // 20 = Consciência Negra (sexta)
  });

  it('abre no dia 10 às 9h, lembra nos dias 15 e 18 e sai depois do prazo', () => {
    expect(marcoDoConsignado(em('2026-12-10T08:59:00'))).toBeNull();
    expect(marcoDoConsignado(em('2026-12-10T09:00:00'))).toEqual({ mes: '2026-12', competencia: '2026-11', prazo: '2026-12-18', marco: 10 });
    expect(marcoDoConsignado(em('2026-12-15T08:00:00'))?.marco).toBe(10); // de madrugada, o marco ainda é o de antes
    expect(marcoDoConsignado(em('2026-12-15T09:00:00'))?.marco).toBe(15);
    expect(marcoDoConsignado(em('2026-12-18T09:00:00'))?.marco).toBe(18);
    expect(marcoDoConsignado(em('2026-12-18T23:59:00'))?.marco).toBe(18);
    expect(marcoDoConsignado(em('2026-12-19T00:00:00'))).toBeNull(); // passou do prazo (sexta, 18)
    expect(marcoDoConsignado(em('2026-12-05T12:00:00'))).toBeNull();
    expect(marcoDoConsignado(em('2027-01-01T08:00:00'))).toBeNull();
  });

  it('em janeiro, a folha é a de dezembro do ano anterior', () => {
    expect(marcoDoConsignado(em('2027-01-12T10:00:00'))).toEqual({ mes: '2027-01', competencia: '2026-12', prazo: '2027-01-20', marco: 10 });
  });

  it('um aviso por mês (os dias 15 e 18 são lembretes pelo marco); o título leva a DATA do prazo', () => {
    const s = situacaoDoConsignado('t1', { mes: '2026-12', competencia: '2026-11', prazo: '2026-12-18', marco: 15 });
    expect(s).toMatchObject({ tipo: 'consignado_do_mes', chave: 'consignado:2026-12', dados: { marco: 15, prazo: '2026-12-18' } });
    expect(s.titulo).toBe('Consignado dos empregados: o repasse vence sexta, 18/12');
    expect(s.detalhe).toContain('folha de novembro');
    expect(s.detalhe).toContain('até 18/12');
    expect(s.detalhe).toContain('multa de 30%');
    expect(`${s.titulo} ${s.detalhe}`).not.toMatch(/https?:|www\.|\.gov\.br/);
  });
});

describe('os lembretes do trabalho — no catálogo', () => {
  it('nascem DESLIGADOS, ao presidente, em "Pessoas e ponto", com texto fixo (sem IA)', () => {
    for (const tipo of ['det_semanal', 'consignado_do_mes'] as const) {
      const t = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!;
      expect(t).toMatchObject({ grupo: 'Pessoas e ponto', jaFunciona: true, padrao: { ligado: false, destinos: ['presidente'] } });
      expect(t.descricao).toContain('modelo de utilidade da Meta');
      expect(grupoEscritoDoTipo(tipo)).toBeNull();
    }
  });
});
