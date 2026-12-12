import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ehCodigoDaRevisao, lerRevisaoDaPlay, segredoDaRevisao } from './revisao-da-play';

// O código fixo do revisor do Google Play (app "Regem Atendimento"): o formato da variável, a comparação e o segredo
// sempre igual. O caminho inteiro, contra o Postgres, está em atendimento-app-pg.spec.ts.
const ID = '3f2c1a9e-7b4d-4c1e-9a2b-1c2d3e4f5a6b';

describe('a variável PLAY_REVISAO_ATENDIMENTO', () => {
  it('ausente ou vazia: desligada, sem aviso', () => {
    expect(lerRevisaoDaPlay(undefined)).toEqual({ revisao: null, invalida: false });
    expect(lerRevisaoDaPlay('  ')).toEqual({ revisao: null, invalida: false });
  });

  it('"0NNNNN:<id>" liga; espaços em volta e o id em maiúsculas são aceitos', () => {
    expect(lerRevisaoDaPlay(`012345:${ID}`)).toEqual({ revisao: { codigo: '012345', equipamentoId: ID }, invalida: false });
    expect(lerRevisaoDaPlay(` 098765 : ${ID.toUpperCase()} `)).toEqual({ revisao: { codigo: '098765', equipamentoId: ID }, invalida: false });
  });

  it('fora do formato fica desligada e avisa: sem o 0 na frente, código curto, id que não é uuid, sem o id', () => {
    for (const v of [`112345:${ID}`, `01234:${ID}`, '012345:nao-e-id', '012345', `0123456:${ID}`, `a12345:${ID}`])
      expect(lerRevisaoDaPlay(v)).toEqual({ revisao: null, invalida: true });
  });

  it('o código da revisão nunca coincide com um gerado: os três geradores vão de 100000 a 999999', () => {
    const fonte = readFileSync(join(__dirname, 'equipamento.service.ts'), 'utf8');
    const geradores = fonte.match(/String\(100000 \+ Math\.floor\(randomInt\(900000\)\)\)/g) ?? [];
    expect(geradores).toHaveLength(3);
    expect(fonte.match(/randomInt\(/g)).toHaveLength(3); // nenhum outro sorteio de código
  });
});

describe('o código digitado e o segredo do celular do revisor', () => {
  const revisao = { codigo: '012345', equipamentoId: ID };

  it('só o código exato, e nada sem a revisão ligada', () => {
    expect(ehCodigoDaRevisao('012345', revisao)).toBe(true);
    expect(ehCodigoDaRevisao('012346', revisao)).toBe(false);
    expect(ehCodigoDaRevisao('12345', revisao)).toBe(false);
    expect(ehCodigoDaRevisao('012345', null)).toBe(false);
  });

  it('o segredo é o mesmo a cada pareamento e muda com o código, o equipamento e o segredo do servidor', () => {
    const chave = 'segredo-do-servidor-de-teste-123';
    const s = segredoDaRevisao(revisao, chave);
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(segredoDaRevisao(revisao, chave)).toBe(s);
    expect(segredoDaRevisao({ ...revisao, codigo: '054321' }, chave)).not.toBe(s);
    expect(segredoDaRevisao({ ...revisao, equipamentoId: ID.replace('3f', '4f') }, chave)).not.toBe(s);
    expect(segredoDaRevisao(revisao, `${chave}-outro`)).not.toBe(s);
  });

  it('sem o segredo do servidor (ou fraco), não há segredo', () => {
    expect(segredoDaRevisao(revisao, undefined)).toBeNull();
    expect(segredoDaRevisao(revisao, 'curto')).toBeNull();
  });
});
