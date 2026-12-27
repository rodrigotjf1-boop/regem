import { recusou } from '../conciliacao/conciliacao-pg.teste-spec';
import { LIMITES, VagasDeBaixar } from './pacote.vagas';

// O teto de quantos arquivos se montam ao mesmo tempo, com um relógio que a spec anda.

function comRelogio() {
  const relogio = { ms: 5_000 };
  const vagas = new VagasDeBaixar(LIMITES, () => relogio.ms);
  /** O código da recusa. Nulo: a vaga foi dada, e já solta. */
  const cabe = (de: string): string | null => {
    try {
      vagas.tomar(de)();
      return null;
    } catch (reason) {
      return recusou({ status: 'rejected', reason });
    }
  };
  return { relogio, vagas, cabe };
}

describe('as vagas de baixar', () => {
  it('um link baixa um arquivo por vez; solta a vaga, cabe o próximo', () => {
    const { vagas, cabe } = comRelogio();
    const soltar = vagas.tomar('link:rita');
    expect([cabe('link:rita'), cabe('link:paulo')]).toEqual(['JA_BAIXANDO', null]);
    soltar();
    expect(cabe('link:rita')).toBeNull();
  });

  it('dois ao mesmo tempo em toda a nuvem; o terceiro espera', () => {
    const { vagas, cabe } = comRelogio();
    const [a] = [vagas.tomar('link:rita'), vagas.tomar('link:paulo')];
    expect(cabe('link:ivo')).toBe('MUITOS_BAIXANDO');
    a();
    expect(cabe('link:ivo')).toBeNull();
  });

  it('cinco por minuto em cada link; a recusa não conta, e o outro link não paga por este', () => {
    const { relogio, cabe } = comRelogio();
    const cinco = Array.from({ length: 5 }, () => {
      relogio.ms += 1_000;
      return cabe('link:rita');
    });
    expect([cinco, cabe('link:rita'), cabe('link:rita'), cabe('link:paulo')]).toEqual([[null, null, null, null, null], 'ESPERE', 'ESPERE', null]);
    // Um minuto depois do primeiro, cabe um só: os outros quatro ainda contam.
    relogio.ms += 56_000;
    expect([cabe('link:rita'), cabe('link:rita')]).toEqual([null, 'ESPERE']);
    relogio.ms += 60_000;
    expect(cabe('link:rita')).toBeNull();
  });

  it('soltar duas vezes é o mesmo que uma, e a vaga esquecida volta pelo prazo', () => {
    const { relogio, vagas, cabe } = comRelogio();
    const velha = vagas.tomar('link:rita');
    relogio.ms += LIMITES.prazoMs - 1;
    expect(cabe('link:rita')).toBe('JA_BAIXANDO');
    relogio.ms += 1;
    const nova = vagas.tomar('link:rita');
    // Quem sumiu volta e solta a dele: a de agora continua ocupada.
    velha();
    velha();
    expect(cabe('link:rita')).toBe('JA_BAIXANDO');
    nova();
    expect(cabe('link:rita')).toBeNull();
  });
});
