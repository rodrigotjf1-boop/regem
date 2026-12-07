import {
  AJUSTES_DO_TEMPO_PADRAO,
  CAUSA_TEXTO_MAX,
  CHUVA_VALE_MIN,
  ajustesDaLinha,
  chuvaVale,
  conferirAjustesDoTempo,
  conferirCausa,
  minimoQueVale,
  prazoDaConta,
  type AjustesDoTempo,
} from './tempo-estimado-ajustes';

// A RÉGUA ÚNICA DA F2b do tempo estimado (mig 561 — `docs/plano-tempo-estimado.md`): os ajustes da loja (o padrão no leitor, os
// limites do protótipo, o ausente que mantém), a conta do prazo com a margem, o extra da chuva, o mínimo e o máximo; a chuva que
// vale 2 h; e a causa do episódio. Sem banco: o que o banco faz (o "só o que mudou", a marca única) está no `tempo-estimado-pg.spec`.

const padrao = (): AjustesDoTempo => ({ ...AJUSTES_DO_TEMPO_PADRAO });

describe('os ajustes do tempo estimado (F2b)', () => {
  it('o padrão do protótipo: margem 15, sem mínimo próprio, máximo 90, +10 na chuva, "Avisar no início" desligado', () => {
    expect(AJUSTES_DO_TEMPO_PADRAO).toEqual({ margemMin: 15, minimoMin: null, maximoMin: 90, extraChuvaMin: 10, avisoNoInicio: false });
    expect(Object.isFrozen(AJUSTES_DO_TEMPO_PADRAO)).toBe(true);
  });

  it('a linha da loja vira os ajustes; sem linha, o padrão; valor fora da régua cai no padrão daquele campo, nunca no vizinho', () => {
    expect(ajustesDaLinha(null)).toEqual(padrao());
    expect(ajustesDaLinha(undefined)).toEqual(padrao());
    expect(ajustesDaLinha({ margem_min: 20, minimo_min: 30, maximo_min: 120, extra_chuva_min: 0, aviso_no_inicio: true })).toEqual({
      margemMin: 20,
      minimoMin: 30,
      maximoMin: 120,
      extraChuvaMin: 0,
      avisoNoInicio: true,
    });
    // O banco devolve smallint como número; o texto numérico também vale.
    expect(ajustesDaLinha({ margem_min: '25', maximo_min: '60', extra_chuva_min: '5' })).toMatchObject({ margemMin: 25, maximoMin: 60, extraChuvaMin: 5 });
    // Fora da régua: o padrão de cada um; o mínimo que não fica abaixo do máximo vira "o padrão" (null).
    expect(ajustesDaLinha({ margem_min: 99, minimo_min: 100, maximo_min: 90, extra_chuva_min: -1, aviso_no_inicio: 'sim' })).toEqual({
      margemMin: 15,
      minimoMin: null,
      maximoMin: 90,
      extraChuvaMin: 10,
      avisoNoInicio: false,
    });
  });

  it('o mínimo que vale: o da loja; sem ele, o configurado − 10 (nunca abaixo de 5); sem configurado, 20', () => {
    expect(minimoQueVale({ ...padrao(), minimoMin: 35 }, 50)).toBe(35);
    expect(minimoQueVale(padrao(), 45)).toBe(35);
    expect(minimoQueVale(padrao(), 12)).toBe(5);
    expect(minimoQueVale(padrao(), null)).toBe(20);
  });

  it('a conta: preparo + trajeto + a chuva (só confirmada) + a margem, para cima de 5 em 5, entre o mínimo e o máximo', () => {
    const conta = (preparoMin: number, trajetoMin: number, chovendo: boolean, ajustes: AjustesDoTempo = padrao(), configuradoMin: number | null = 45) =>
      prazoDaConta({ preparoMin, trajetoMin, chovendo, ajustes, configuradoMin });
    expect(conta(18, 13, false)).toBe(50); // 18 + 13 + 15 = 46 → 50
    expect(conta(18, 13, true)).toBe(60); // + 10 da chuva = 56 → 60
    expect(conta(18, 13, true, { ...padrao(), margemMin: 20, extraChuvaMin: 5 })).toBe(60); // 18 + 13 + 5 + 20 = 56 → 60
    expect(conta(18, 13, true, { ...padrao(), extraChuvaMin: 0 })).toBe(conta(18, 13, false)); // extra 0: a chuva não muda nada
    expect(conta(5, 5, false)).toBe(35); // 25 → o mínimo (45 − 10)
    expect(conta(5, 5, false, { ...padrao(), minimoMin: 40 })).toBe(40);
    expect(conta(80, 30, true)).toBe(90); // 135 → o máximo vence
    expect(conta(80, 30, true, { ...padrao(), minimoMin: 100, maximoMin: 120 })).toBe(120);
    // A lentidão que o trajeto medido já mostra desconta do extra da chuva (não conta duas vezes); nunca vira desconto no prazo.
    const comLentidao = (lentidaoNoTrajetoMin: number) =>
      prazoDaConta({ preparoMin: 18, trajetoMin: 13, chovendo: true, ajustes: padrao(), configuradoMin: 45, lentidaoNoTrajetoMin });
    expect(comLentidao(0)).toBe(60); // 18 + 13 + 10 + 15 = 56 → 60
    expect(comLentidao(6)).toBe(50); // + 4 = 50
    expect(comLentidao(15)).toBe(50); // + 0 = 46 → 50 (o mesmo que sem chuva)
    expect(comLentidao(-5)).toBe(60); // trajeto mais rápido que o normal: o extra inteiro, nunca mais que ele
    // O máximo vence o mínimo quando os dois se cruzam por um configurado alto (nunca acima do máximo).
    expect(conta(5, 5, false, { ...padrao(), maximoMin: 30 }, 60)).toBe(30);
  });

  describe('salvar: a conferência antes de gravar', () => {
    it('o ausente mantém (V16); só o que mudou volta em "mudou"; o mesmo valor não muda nada', () => {
      const antes = { ...padrao(), margemMin: 20 };
      expect(conferirAjustesDoTempo({ maximoMin: 100 }, antes, false)).toEqual({ novos: { ...antes, maximoMin: 100 }, mudou: ['maximoMin'] });
      expect(conferirAjustesDoTempo({ margemMin: 20 }, antes, false).mudou).toEqual([]);
      expect(conferirAjustesDoTempo({}, antes, false).mudou).toEqual([]);
      expect(conferirAjustesDoTempo({ minimoMin: 30, extraChuvaMin: 0 }, antes, false).mudou.sort()).toEqual(['extraChuvaMin', 'minimoMin']);
      // O mínimo vazio volta ao padrão.
      expect(conferirAjustesDoTempo({ minimoMin: null }, { ...antes, minimoMin: 30 }, false)).toMatchObject({ novos: { minimoMin: null }, mudou: ['minimoMin'] });
    });

    it('os limites do protótipo: inteiro, dentro da régua; o mínimo abaixo do máximo (com o máximo novo)', () => {
      const ok = (dto: unknown) => conferirAjustesDoTempo(dto, padrao(), false);
      for (const dto of [{ margemMin: 4 }, { margemMin: 31 }, { margemMin: 15.5 }, { margemMin: '15' }, { maximoMin: 181 }, { extraChuvaMin: -1 }, { extraChuvaMin: 31 }, { minimoMin: 4 }, { minimoMin: 'vazio' }]) {
        expect(() => ok(dto)).toThrow('Use de');
      }
      expect(ok({ margemMin: 5, maximoMin: 180, extraChuvaMin: 30, minimoMin: 179 }).novos).toEqual({ margemMin: 5, minimoMin: 179, maximoMin: 180, extraChuvaMin: 30, avisoNoInicio: false });
      expect(() => ok({ minimoMin: 90 })).toThrow('O mínimo precisa ser menor que o máximo.');
      expect(() => conferirAjustesDoTempo({ maximoMin: 30 }, { ...padrao(), minimoMin: 40 }, false)).toThrow('O mínimo precisa ser menor que o máximo.');
    });

    it('campo desconhecido e os "publicar" (F3/F4) são 400 antes de gravar (V158); corpo que não é objeto também', () => {
      expect(() => conferirAjustesDoTempo({ margem: 20 }, padrao(), false)).toThrow('Ajuste desconhecido: "margem".');
      for (const k of ['publicarCardapio', 'publicarIfood', 'publicar99', 'publicarAnotaai']) {
        expect(() => conferirAjustesDoTempo({ [k]: true }, padrao(), true)).toThrow('ainda não está disponível');
      }
      for (const dto of [null, undefined, 'margem', [1], 7]) expect(() => conferirAjustesDoTempo(dto, padrao(), false)).toThrow('Mande os ajustes');
    });

    it('"Avisar no início": liga só com a curva pronta; desligar, sempre; o já ligado continua mesmo se a curva sumir; só booleano (V15)', () => {
      expect(() => conferirAjustesDoTempo({ avisoNoInicio: true }, padrao(), false)).toThrow('curva da carga');
      expect(conferirAjustesDoTempo({ avisoNoInicio: true }, padrao(), true)).toMatchObject({ novos: { avisoNoInicio: true }, mudou: ['avisoNoInicio'] });
      expect(conferirAjustesDoTempo({ avisoNoInicio: false }, { ...padrao(), avisoNoInicio: true }, false)).toMatchObject({ mudou: ['avisoNoInicio'] });
      expect(conferirAjustesDoTempo({ avisoNoInicio: true }, { ...padrao(), avisoNoInicio: true }, false).mudou).toEqual([]);
      for (const v of ['sim', 1, null]) expect(() => conferirAjustesDoTempo({ avisoNoInicio: v }, padrao(), true)).toThrow('Informe "avisoNoInicio"');
    });
  });
});

describe('a chuva (o "Está chovendo" vale 2 h)', () => {
  const t0 = new Date('2026-12-06T22:00:00.000Z');
  const min = (m: number) => new Date(t0.getTime() + m * 60_000);
  const marca = { inicio: t0, ate: min(CHUVA_VALE_MIN), fim: null as Date | null };

  it('vale do início até o "até" (exclusivo); "Parou de chover" fecha antes; sem marca, não vale', () => {
    expect(CHUVA_VALE_MIN).toBe(120);
    expect(chuvaVale(marca, t0)).toBe(true);
    expect(chuvaVale(marca, min(119))).toBe(true);
    expect(chuvaVale(marca, min(120))).toBe(false);
    expect(chuvaVale(marca, min(-1))).toBe(false);
    expect(chuvaVale({ ...marca, fim: min(30) }, min(29))).toBe(true);
    expect(chuvaVale({ ...marca, fim: min(30) }, min(30))).toBe(false);
    expect(chuvaVale(null, t0)).toBe(false);
    expect(chuvaVale(undefined, t0)).toBe(false);
  });
});

describe('a causa do episódio', () => {
  it('uma das seis, nos tipos que pedem; a medida suspeita não pede; "Outra" pede o texto; o texto aparado e com teto', () => {
    expect(conferirCausa({ causa: 'chuva' }, 'alta_demanda')).toEqual({ causa: 'chuva', texto: null });
    for (const tipo of ['atraso_fora_padrao', 'demanda_acima', 'demanda_abaixo_pico']) expect(conferirCausa({ causa: 'evento' }, tipo).causa).toBe('evento');
    expect(() => conferirCausa({ causa: 'chuva' }, 'medida_suspeita')).toThrow('não pede causa');
    expect(() => conferirCausa({ causa: 'outra' }, 'alta_demanda')).toThrow('Conte o que houve');
    expect(() => conferirCausa({ causa: 'outra', texto: '   ' }, 'alta_demanda')).toThrow('Conte o que houve');
    expect(conferirCausa({ causa: 'outra', texto: '  jogo do Brasil  ' }, 'alta_demanda')).toEqual({ causa: 'outra', texto: 'jogo do Brasil' });
    expect(() => conferirCausa({ causa: 'insumo', texto: 'x'.repeat(CAUSA_TEXTO_MAX + 1) }, 'alta_demanda')).toThrow(`até ${CAUSA_TEXTO_MAX} letras`);
    expect(() => conferirCausa({ causa: 'faltou gente' }, 'alta_demanda')).toThrow('Escolha o que aconteceu.');
    expect(() => conferirCausa({ causa: 'insumo', texto: 12 }, 'alta_demanda')).toThrow('precisa ser um texto');
    expect(() => conferirCausa({ causa: 'insumo', quem: 'x' }, 'alta_demanda')).toThrow('Campo desconhecido: "quem".');
    for (const dto of [null, 'chuva', ['chuva']]) expect(() => conferirCausa(dto, 'alta_demanda')).toThrow('Escolha o que aconteceu.');
  });
});
