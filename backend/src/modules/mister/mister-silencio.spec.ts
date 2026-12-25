import { AREAS, areaDoAviso, ehArea } from './mister-areas';
import { TIPOS_DE_AVISO, regraQueVale, conferirRegras, destinosAceitos } from './mister-avisos.regras';
import { Calado, duracaoDoQuieto, esperaDoRelatorio, estaCalado, estaQuieto, FURAM_O_SILENCIO, lerQuieto, minutosDesdeOFim, ordemQueSegura } from './mister-silencio';
import { AVISOS_OBRIGATORIOS, ehAvisoObrigatorio } from './mister-travas';

const noite = { das: '22:00', as: '07:00' };
const agora = new Date('2026-12-21T02:30:00Z'); // 23:30 em São Paulo
const as = (hora: string) => ({ instante: agora, hora });
const calado = (c: Partial<Calado>): Calado => ({ escopo: 'caso', alvo: 'a1', ate: null, ...c });

describe('o horário de ficar quieto', () => {
  it('passa da meia-noite, e no minuto do fim ele já pode falar', () => {
    for (const h of ['22:00', '23:59', '00:00', '06:59']) expect([h, estaQuieto(noite, h)]).toEqual([h, true]);
    for (const h of ['07:00', '12:00', '21:59']) expect([h, estaQuieto(noite, h)]).toEqual([h, false]);
    expect(estaQuieto({ das: '13:00', as: '14:30' }, '13:45')).toBe(true);
    expect(estaQuieto({ das: '13:00', as: '14:30' }, '14:30')).toBe(false);
  });

  it('o horário estragado ou igual nas duas pontas vale como sem horário: ninguém fica calado por engano', () => {
    for (const [d, a] of [['22:00', '22:00'], ['25:00', '07:00'], ['22:00', ''], [null, null], ['9:00', '10:00']]) expect(lerQuieto(d, a)).toBeNull();
    expect(estaQuieto(null, '23:00')).toBe(false);
  });

  it('o relatório marcado para dentro do horário espera até o fim; o de fora não espera', () => {
    expect(esperaDoRelatorio(noite, '06:30')).toBe(30);
    expect(esperaDoRelatorio(noite, '23:00')).toBe(8 * 60);
    expect(esperaDoRelatorio(noite, '08:00')).toBe(0);
    expect(esperaDoRelatorio(null, '23:00')).toBe(0);
  });

  it('conta os minutos desde o fim, e nada enquanto ele vale', () => {
    expect(minutosDesdeOFim(noite, '07:00')).toBe(0);
    expect(minutosDesdeOFim(noite, '09:30')).toBe(150);
    expect(minutosDesdeOFim(noite, '23:00')).toBeNull();
    expect(duracaoDoQuieto(noite)).toBe(540);
  });
});

describe('a ordem da pessoa', () => {
  const quieto = { quieto: noite, calados: [] };

  it('o silêncio segura o aviso comum e o obrigatório que pode esperar, e deixa passar os que furam', () => {
    expect(ordemQueSegura({ origem: 'aviso', assunto: 'impressora' }, quieto, as('23:30'))).toBe('silencio');
    for (const t of AVISOS_OBRIGATORIOS)
      expect([t, ordemQueSegura({ origem: 'aviso', assunto: t, obrigatorio: true }, quieto, as('23:30'))]).toEqual([t, (FURAM_O_SILENCIO as readonly string[]).includes(t) ? null : 'silencio']);
    expect(ordemQueSegura({ origem: 'aviso', assunto: 'impressora' }, quieto, as('08:00'))).toBeNull();
  });

  it('a hora que a própria pessoa marcou não espera', () => {
    expect(ordemQueSegura({ origem: 'regra', assunto: 'regra', horaMarcada: true }, quieto, as('23:30'))).toBeNull();
    expect(ordemQueSegura({ origem: 'regra', assunto: 'regra' }, quieto, as('23:30'))).toBe('silencio');
  });

  it('"não me mande isso" cala o caso, o tipo ou a área, e só aviso e sugestão', () => {
    const p = { origem: 'aviso', assunto: 'validade_pendente', ref: 'a1' };
    const com = (c: Calado) => ordemQueSegura(p, { quieto: null, calados: [c] }, as('12:00'));
    expect(com(calado({}))).toBe('calado');
    expect(com(calado({ alvo: 'outro' }))).toBeNull();
    expect(com(calado({ escopo: 'tipo', alvo: 'validade_pendente' }))).toBe('calado');
    expect(com(calado({ escopo: 'area', alvo: 'Estoque' }))).toBe('calado');
    expect(com(calado({ escopo: 'area', alvo: 'Marketing' }))).toBeNull();
    expect(ordemQueSegura({ ...p, origem: 'relatorio' }, { quieto: null, calados: [calado({})] }, as('12:00'))).toBeNull();
  });

  it('o aviso obrigatório nunca é calado, nem pela área inteira', () => {
    const calados = [calado({ escopo: 'area', alvo: 'Fiscal' }), calado({ escopo: 'tipo', alvo: 'certificado' }), calado({})];
    expect(ordemQueSegura({ origem: 'aviso', assunto: 'certificado', ref: 'a1', obrigatorio: true }, { quieto: null, calados }, as('12:00'))).toBeNull();
  });

  it('a ordem com hora para acabar deixa de valer na hora', () => {
    const c = calado({ ate: agora });
    expect(estaCalado([c], { tipo: 'x', caso: 'a1' }, new Date(agora.getTime() - 1))).toBe(true);
    expect(estaCalado([c], { tipo: 'x', caso: 'a1' }, agora)).toBe(false);
  });
});

describe('as áreas da loja', () => {
  it('todo tipo de aviso tem a sua área, e são 17', () => {
    expect(AREAS).toHaveLength(17);
    expect(TIPOS_DE_AVISO.filter((t) => !ehArea(areaDoAviso(t.tipo))).map((t) => t.tipo)).toEqual([]);
    for (const t of AVISOS_OBRIGATORIOS) expect([t, ehArea(areaDoAviso(t))]).toEqual([t, true]);
  });
});

describe('o cadeado do aviso obrigatório', () => {
  const daLista = TIPOS_DE_AVISO.filter((t) => ehAvisoObrigatorio(t.tipo));

  it('vale ligado e com os destinos do padrão, também se a empresa o tinha desligado antes', () => {
    expect(daLista.length).toBeGreaterThan(0);
    for (const t of daLista) {
      const r = regraQueVale(t.tipo, { ligado: false, destinos: ['tela'] });
      expect([t.tipo, r.ligado]).toEqual([t.tipo, true]);
      // A tela fica só onde o tipo a aceita (o do vencimento vai só ao WhatsApp do presidente e do gerente — VD-2).
      const aTelaVale = destinosAceitos(t.tipo).includes('tela');
      expect(r.destinos).toEqual(expect.arrayContaining([...t.padrao.destinos, ...(aTelaVale ? ['tela'] : [])]));
      if (!aTelaVale) expect(r.destinos).not.toContain('tela');
      expect(new Set(r.destinos).size).toBe(r.destinos.length);
    }
  });

  it('a tela não desliga nem tira o destino do padrão; acrescentar pode', () => {
    for (const t of daLista) {
      const regra = { tipo: t.tipo, ligado: true, destinos: [...t.padrao.destinos], escalaMin: null, escalaPara: [], parametro: null };
      expect(conferirRegras({ regras: [{ ...regra, ligado: false }] })).toEqual({ erro: expect.stringContaining('obrigatório') });
      expect(conferirRegras({ regras: [{ ...regra, destinos: ['kds'] }] })).toEqual({ erro: expect.stringContaining('obrigatório') });
      // O repasse retido é só do presidente (CN-13): nem acrescentar pode.
      expect(conferirRegras({ regras: [{ ...regra, destinos: [...t.padrao.destinos, 'gerente'] }] })).toEqual(
        destinosAceitos(t.tipo).includes('gerente') ? [expect.objectContaining({ tipo: t.tipo })] : { erro: expect.stringContaining('só pelo WhatsApp do presidente') },
      );
    }
  });

  it('o aviso comum continua podendo ser desligado', () => {
    expect(regraQueVale('impressora', { ligado: false, destinos: ['tela'] }).ligado).toBe(false);
  });
});
