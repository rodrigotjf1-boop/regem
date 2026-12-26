import * as vagas from '../vagas/vagas';
import {
  CARGO, COMECA, DIA, DECISAO, EQUIPE, GRAU, MEIO, MOTIVO, ORIGEM, SETOR, SITUACAO, TEMPO, TURNO_DO_ESTUDO, UBER, VINCULO, nomeDaFuncao, nomeDe,
} from './nomes-da-ficha';

// A cópia que a pessoa recebe não leva código: o que a ficha de vaga ganhar de novo precisa de nome aqui.

describe('os nomes da ficha na cópia', () => {
  it.each([
    ['setor', vagas.SETORES, SETOR], ['dia', vagas.DIAS, DIA], ['tempo', vagas.TEMPOS, TEMPO], ['vínculo', vagas.VINCULOS, VINCULO], ['cargo', vagas.CARGOS, CARGO],
    ['equipe', vagas.EQUIPES, EQUIPE], ['grau de quem estuda', vagas.GRAU_ATUAL, GRAU], ['grau de quem parou', vagas.GRAU_FINAL, GRAU], ['turno do estudo', vagas.TURNOS_ESTUDO, TURNO_DO_ESTUDO],
    ['meio de transporte', vagas.MEIOS, MEIO], ['motivo do aplicativo de corrida', vagas.UBER_MOTIVOS, UBER], ['quando começa', vagas.COMECA, COMECA],
    ['como soube', vagas.ORIGENS_DECLARADAS, ORIGEM], ['situação', vagas.SITUACOES, SITUACAO],
  ] as [string, readonly string[], Record<string, string>][])('todo código de %s tem nome', (_, codigos, nomes) => {
    expect(codigos.length).toBeGreaterThan(1);
    expect(codigos.filter((c) => !nomes[c])).toEqual([]);
  });

  it('a decisão da vaga e o motivo são listas fechadas, com nome', () => {
    expect(Object.keys(DECISAO).sort()).toEqual(['clt_12x36', 'clt_5x2', 'intermitente', 'nao_seguir']);
    expect(Object.keys(MOTIVO).sort()).toEqual(['horario', 'impedimento_legal', 'vaga_preenchida']);
  });

  it('o código sem nome sai legível, e o vazio não vira nada', () => {
    expect(nomeDaFuncao('chapeiro')).toBe('Chapeiro(a)');
    expect(nomeDaFuncao('confeiteiro_da-noite')).toBe('Confeiteiro da noite');
    expect(nomeDe(TEMPO, 'constructor')).toBe('Constructor');
    expect(nomeDe(TEMPO, null)).toBe('');
  });
});
