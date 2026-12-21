import { AchadoGuardado, achadoParaOHub, decisaoDoHub, historiaParaOHub, regraParaOHub } from './vigia-no-hub';

// O que vai à fila de achados do hub e o que volta dela (AG4, fase 2). Os limites são os do contrato do hub
// (`docs/console-hub.md`, `POST /achados`): fora deles a entrega é recusada inteira.

const CONSOLE = 'https://app.exemplo.com/distribuicao';
const guardado = (o: Partial<AchadoGuardado> = {}): AchadoGuardado => ({
  impressao: 'a'.repeat(64),
  tipo: 'prova',
  gravidade: 'media',
  titulo: 'A lista some depois das 21h',
  arquivo: 'backend/src/x.service.ts',
  linha: 12,
  regra: 'V46',
  cenario: 'A consulta usa o dia do banco.',
  correcao: 'Usar o dia da loja.',
  situacao: 'novo',
  vezes: 2,
  primeiro_em: '2026-12-10T12:00:00.000Z',
  ultimo_em: '2026-12-15T12:00:00.000Z',
  decidido_em: null,
  decisao_link: null,
  decisao_motivo: null,
  ...o,
});

describe('a regra no formato do hub', () => {
  it.each([
    ['V46', 'regra_v46'],
    ['v6', 'regra_v6'],
    ['multi-empresa', 'multi_empresa'],
    ['Regra multi-empresa (permissão)', 'regra_multi_empresa_permissao'],
    ['telemetria:1a2b3c', 'telemetria'],
    ['21000', 'regra_21000'],
    ['  ', 'sem_regra'],
    ['—', 'sem_regra'],
    [null, 'sem_regra'],
    ['x'.repeat(90), 'x'.repeat(60)],
  ])('%s → %s', (de, para) => {
    expect(regraParaOHub(de)).toBe(para);
    expect(regraParaOHub(de)).toMatch(/^[a-z][a-z0-9_]{2,60}$/);
  });
});

describe('o achado que vai ao hub', () => {
  it('o de gravidade média leva o que acontece, o lugar e a correção; a suspeita vai como suspeita', () => {
    expect(achadoParaOHub(guardado(), CONSOLE)).toEqual({
      regra: 'regra_v46',
      chave: 'a'.repeat(64),
      assunto: 'codigo',
      gravidade: 'media',
      titulo: 'A lista some depois das 21h',
      consequencia: 'A consulta usa o dia do banco.',
      evidencia: 'O vigia provou. Lugar: backend/src/x.service.ts:12. Regra: V46.',
      prova_em: `Console do Regem, aba "Vigia de código": ${CONSOLE}`,
      conserto: 'Usar o dia da loja.',
    });
    expect(achadoParaOHub(guardado({ tipo: 'suspeita', gravidade: 'critica' }), CONSOLE)).toMatchObject({ gravidade: 'suspeita', consequencia: 'A consulta usa o dia do banco.', evidencia: expect.stringMatching(/^Sem prova ainda/) });
  });

  it.each(['critica', 'alta'])('a falha %s provada vai só com o título e o lugar: nem o cenário nem a correção', (gravidade) => {
    const a = achadoParaOHub(guardado({ gravidade, cenario: 'PASSO-A-PASSO', correcao: 'CORRECAO-DETALHADA' }), CONSOLE);
    expect(JSON.stringify(a)).not.toMatch(/PASSO-A-PASSO|CORRECAO-DETALHADA/);
    expect(a).toMatchObject({ gravidade, consequencia: expect.stringContaining('no console do Regem') });
    expect(a.conserto).toBeUndefined();
  });

  it('cabe nos limites do contrato, por maior que seja o texto', () => {
    const a = achadoParaOHub(guardado({ titulo: 't'.repeat(400), cenario: 'c'.repeat(4000), correcao: 'k'.repeat(4000), arquivo: `${'p/'.repeat(140)}x.ts`, regra: 'r'.repeat(60) }), `https://${'d'.repeat(400)}.com`);
    expect([a.titulo.length, a.consequencia.length, a.conserto!.length, a.prova_em!.length]).toEqual([200, 600, 600, 300]);
    expect(a.evidencia!.length).toBeLessThanOrEqual(1000);
    expect(achadoParaOHub(guardado({ cenario: null, correcao: '  ' }), CONSOLE)).not.toHaveProperty('conserto');
    expect(achadoParaOHub(guardado({ cenario: null }), CONSOLE).consequencia.length).toBeGreaterThan(10);
  });
});

describe('a história leva o que foi decidido aqui, sem dizer quem', () => {
  const em = '2026-12-16T09:00:00.000Z';
  it('novo e voltou vão abertos, com as datas e as vezes', () => {
    const h = historiaParaOHub(guardado({ situacao: 'voltou' }), CONSOLE);
    expect(h).toMatchObject({ aberto_em: '2026-12-10T12:00:00.000Z', visto_em: '2026-12-15T12:00:00.000Z', vezes: 2 });
    expect(h.decisao).toBeUndefined();
  });
  it('tarefa, corrigido e não se aplica', () => {
    const link = 'https://github.com/x/y/pull/1';
    expect(historiaParaOHub(guardado({ situacao: 'tarefa', decidido_em: em, decisao_link: link }), CONSOLE).decisao).toEqual({ em, tarefa: link });
    // O endereço comprido não vai cortado (link quebrado): vai a frase.
    expect(historiaParaOHub(guardado({ situacao: 'tarefa', decidido_em: em, decisao_link: `https://x.com/${'a'.repeat(250)}` }), CONSOLE).decisao).toEqual({ em, tarefa: 'Virou tarefa no console do Regem' });
    expect(historiaParaOHub(guardado({ situacao: 'corrigido', decidido_em: em, decisao_link: link }), CONSOLE).decisao).toEqual({ em, desfecho: 'corrigido', motivo: `Marcado como corrigido no console do Regem: ${link}` });
    const n = historiaParaOHub(guardado({ situacao: 'nao_se_aplica', decidido_em: em, decisao_motivo: 'm'.repeat(1000) }), CONSOLE).decisao;
    expect(n).toMatchObject({ em, desfecho: 'nao_se_aplica' });
    expect((n as { motivo: string }).motivo).toHaveLength(600);
    // Sem a data da decisão (linha antiga), vale a última vez que foi visto.
    expect(historiaParaOHub(guardado({ situacao: 'corrigido' }), CONSOLE).decisao).toMatchObject({ em: '2026-12-15T12:00:00.000Z' });
  });
});

describe('o que a fila do hub decidiu, na situação daqui', () => {
  const no = (o: object) => decisaoDoHub({ chave: 'c', codigo: 'A-0007', situacao: 'decidir', desfecho: null, motivo: null, tarefa: null, vale_ate: null, visto_em: '2026-12-20T12:00:00Z', fechado_em: null, ...o } as any);
  it.each([
    [{}, { para: 'aberto', link: null, motivo: null, em: null }],
    [{ situacao: 'tarefa', tarefa: 'https://github.com/x/y/pull/9' }, { para: 'tarefa', link: 'https://github.com/x/y/pull/9', motivo: null }],
    [{ situacao: 'tarefa', tarefa: 'PR 215' }, { para: 'tarefa', link: null, motivo: 'PR 215' }],
    [{ situacao: 'tarefa', tarefa: 'javascript:alert(1)' }, { para: 'tarefa', link: null }],
    [{ situacao: 'prova', tarefa: 'PR 215' }, { para: 'tarefa', motivo: 'PR 215 · Marcado como corrigido na fila do hub; falta a prova.' }],
    [{ situacao: 'fechado', desfecho: 'corrigido', motivo: 'ok', fechado_em: '2026-12-20T13:00:00Z' }, { para: 'corrigido', motivo: 'ok', em: '2026-12-20T13:00:00Z' }],
    [{ situacao: 'fechado', desfecho: 'nao_se_aplica', motivo: 'só no PC' }, { para: 'nao_se_aplica', motivo: 'só no PC' }],
    [{ situacao: 'fechado', desfecho: 'alarme_falso', motivo: 'exemplo' }, { para: 'nao_se_aplica', motivo: 'exemplo' }],
  ])('%j', (de, para) => expect(no(de)).toMatchObject({ chave: 'c', codigo: 'A-0007', ...para }));
});
