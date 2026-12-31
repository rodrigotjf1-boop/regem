import { randomUUID } from 'node:crypto';
import { naLoja, type BancoDasVagas } from './banco-das-vagas.teste-spec';

// A migration 664 no banco de verdade: roda duas vezes, a conferência dela vem toda verde e os índices seguram o que não pode repetir.
export function provaDaMigrationDasVagas(banco: BancoDasVagas): void {
  describe('a migration 664', () => {
    const caiEm = (p: Promise<unknown>) => p.then(() => 'gravou', (e) => e.constraint ?? e.message);

    it('rodada de novo, a conferência do fim dela vem toda verde', () => {
      expect(banco.conferenciaDasVagas.map((l) => l.objeto)).toEqual([
        'vaga_aberta', 'entrevista_convite', 'entrevista_horario', 'vaga_ajuste', 'os índices que não deixam repetir', 'a regra por empresa',
      ]);
      expect(banco.conferenciaDasVagas.filter((l) => !l.ok)).toEqual([]);
    });

    it('a mesma função não abre duas vezes na mesma loja, e depois de fechada abre de novo', async () => {
      const primeira = await banco.vaga(banco.centro, 'chapa');
      expect(await caiEm(banco.vaga(banco.centro, 'chapa'))).toBe('uq_vaga_aberta_funcao');
      await banco.vaga(banco.norte, 'chapa');
      await banco.q(`update vaga_aberta set fechada_em = $2 where id = $1`, [primeira, naLoja('2027-04-01', '10:00')]);
      await banco.vaga(banco.centro, 'chapa');
    });

    it('o horário, o dia e o texto fora da regra não entram', async () => {
      expect(await caiEm(banco.vaga(banco.centro, 'a', { entrada: '18:00', saida: '18:00' }))).toBe('ck_vaga_aberta_horas');
      expect(await caiEm(banco.vaga(banco.centro, 'b', { entrada: '25:00' }))).toBe('ck_vaga_aberta_horas');
      expect(await caiEm(banco.vaga(banco.centro, 'c', { dias: [] }))).toBe('ck_vaga_aberta_dias');
      expect(await caiEm(banco.vaga(banco.centro, 'd', { dias: ['feriado'] }))).toBe('ck_vaga_aberta_dias');
      expect(await caiEm(banco.vaga(banco.centro, 'e', { texto: '' }))).toBe('ck_vaga_aberta_texto');
    });

    it('a pessoa tem um convite vivo por vez, a loja não abre a mesma meia hora duas vezes e um convite não segura dois horários', async () => {
      const vaga = await banco.vaga(banco.centro, 'chapa');
      const pessoa = await banco.ficha(banco.centro);
      const convidar = (mais = {}) =>
        banco.novo('entrevista_convite', {
          tenant_id: banco.T, unidade_id: banco.centro.id, candidato_id: pessoa, vaga_id: vaga, codigo_hash: randomUUID(), vence_em: naLoja('2027-04-20', '10:00'), pedido: randomUUID(), ...mais,
        });
      const convite = await convidar();
      expect(await caiEm(convidar())).toBe('uq_entrevista_convite_vivo');
      const [a, b] = [await banco.horario(banco.centro, '2027-04-14', '15:00'), await banco.horario(banco.centro, '2027-04-14', '15:30')];
      expect(await caiEm(banco.horario(banco.centro, '2027-04-14', '15:00'))).toBe('uq_entrevista_horario_hora');
      await banco.horario(banco.norte, '2027-04-14', '15:00');
      await banco.q(`update entrevista_horario set convite_id = $2 where id = $1`, [a, convite]);
      expect(await caiEm(banco.q(`update entrevista_horario set convite_id = $2 where id = $1`, [b, convite]))).toBe('uq_entrevista_horario_convite');
    });

    it('apagada a ficha, o convite sai junto e o horário volta a ficar livre', async () => {
      const { fichas } = await banco.desenho();
      const donos = () => banco.q(`select count(*)::int as n from entrevista_horario where convite_id is not null`);
      expect(await donos()).toEqual([{ n: 1 }]);
      await banco.q(`delete from candidato where id = $1`, [fichas.cris]);
      expect(await donos()).toEqual([{ n: 0 }]);
      expect(await banco.q(`select count(*)::int as n from entrevista_convite`)).toEqual([{ n: 0 }]);
    });
  });
}
