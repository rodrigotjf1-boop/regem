import type { AuthUser } from '../../../auth/auth-user';
import { barreira } from '../pecas-da-resposta.teste-spec';
import { AGORA, naLoja, recusaDe, type BancoDasAvaliacoes, type LojaDoTeste, type QuemMexe } from '../banco-das-avaliacoes.teste-spec';
import type { DecisaoDoMotivo } from './motivos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MESMO MOTIVO, VÁRIAS VEZES (RC5), contra o banco: quem decide, uma vez só, o recado a quem cuida da loja e o que cala até aparecer mais uma.

/** A pessoa ligou o WhatsApp dela ao Mister. */
let telefones = 0;
export const ligadaAoMister = (banco: BancoDasAvaliacoes, u: AuthUser, o: Record<string, unknown> = {}): Promise<string> =>
  banco.novo('mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone: `55219000${String(10000 + (telefones += 1))}`, ligado_em: AGORA.toISOString(), ...o });
/** Três notas do iFood com a mesma queixa, na mesma loja. */
export async function tresIguais(banco: BancoDasAvaliacoes, loja: LojaDoTeste, texto = 'A batata chegou murcha.'): Promise<string[]> {
  const ids: string[] = [];
  for (const hora of ['19:00', '20:00', '21:00']) ids.push(await banco.deFora('ifood', loja, 2, texto, ['2027-01-13', hora]));
  return ids;
}

export function provaDoMotivo(banco: BancoDasAvaliacoes): void {
  const { T, T2 } = banco;

  describe('o mesmo motivo, várias vezes', () => {
    let quem: QuemMexe;
    const antes = process.env.MISTER_AVISOS_LIGADOS;
    const decidir = (u: AuthUser, loja: LojaDoTeste | null, decisao: DecisaoDoMotivo, o: { mister?: boolean } = {}) =>
      banco.motivos(o).decidir(u, u.unidadeId ?? null, { lojaId: loja?.id ?? null, motivo: 'murcha', decisao });
    const gravadas = () => banco.q(`select decisao, recado, notas, dia::text as dia, olhar_ate::text as ate, unidade_id::text as loja, por_nome as por from avaliacao_motivo_decisao where tenant_id = $1 order by em, id`, [T]);
    const naTela = async (u: AuthUser) => (await banco.avaliacoes().tela(u, u.unidadeId ?? null)).motivos;

    beforeEach(async () => {
      process.env.MISTER_AVISOS_LIGADOS = '1';
      quem = await banco.quemMexe();
    });
    afterEach(() => {
      jest.restoreAllMocks();
      if (antes === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
      else process.env.MISTER_AVISOS_LIGADOS = antes;
    });

    it('o presidente manda o recado a quem cuida da loja: fica gravado, na trilha, e a tela passa a olhar', async () => {
      await tresIguais(banco, banco.norte);
      await ligadaAoMister(banco, quem.gerenteDoNorte);
      expect((await naTela(quem.presidente))[0]).toMatchObject({ estado: 'pede', avisar: 'Nara', podeDecidir: true, comoSaber: 'Olho as notas da Loja Norte até 21/01 e conto se a reclamação parou.' });
      const r = await decidir(quem.presidente, banco.norte, 'avisada');
      expect(r.diz).toBe('O recado vai para Nara pelo Mister. Em 21/01 eu conto como ficou.');
      expect(r.motivos).toMatchObject([{ motivo: 'murcha', estado: 'olhando', podeDecidir: false, decidido: { decisao: 'avisada', olharAte: '2027-01-21', por: 'Paula Presidente', recado: true } }]);
      expect(await gravadas()).toEqual([{ decisao: 'avisada', recado: true, notas: 3, dia: '2027-01-14', ate: '2027-01-21', loja: banco.norte.id, por: 'Paula Presidente' }]);
      expect((await banco.trilha('avaliacao_motivo_decidido', quem.presidente))[0]).toMatchObject({ loja: banco.norte.id, detalhe: { motivo: 'murcha', decisao: 'avisada', notas: 3, recado: true } });
      // Cinco dias depois, as notas ainda contam, e o dia combinado não chegou.
      jest.setSystemTime(new Date('2027-01-19T13:00:00Z'));
      expect((await naTela(quem.presidente))[0].estado).toBe('olhando');
    });

    it('sem ninguém para receber, a própria pessoa fala com a cozinha: anota, e nenhum recado é prometido', async () => {
      await tresIguais(banco, banco.norte);
      await ligadaAoMister(banco, quem.gerenteDoNorte);
      // Ela ligou o WhatsApp, mas a empresa não tem o módulo do Mister.
      const r = await decidir(quem.presidente, banco.norte, 'avisada', { mister: false });
      expect([r.diz, r.motivos[0].avisar]).toEqual(['Anotado. Em 21/01 eu conto como ficou.', null]);
      expect((await gravadas())[0].recado).toBe(false);
    });

    it('quem não recebe: o que não ligou, o que pediu para parar, o excluído, o de outra loja, e todos com o aviso desligado', async () => {
      await tresIguais(banco, banco.norte);
      const avisar = async () => (await naTela(quem.presidente))[0].avisar;
      const v = await ligadaAoMister(banco, quem.gerenteDoNorte, { pausado_em: AGORA.toISOString() });
      await ligadaAoMister(banco, quem.gerente);
      expect(await avisar()).toBeNull();
      await banco.q(`update mister_vinculo set pausado_em = null where id = $1`, [v]);
      expect(await avisar()).toBe('Nara');
      await banco.novo('mister_aviso_regra', { tenant_id: T, tipo: 'avaliacao_motivo', ligado: true, destinos: ['presidente'] });
      expect(await avisar()).toBeNull();
      await banco.q(`update mister_aviso_regra set destinos = $2, ligado = false where tenant_id = $1`, [T, ['presidente', 'gerente']]);
      expect(await avisar()).toBeNull();
      await banco.q(`update mister_aviso_regra set ligado = true where tenant_id = $1`, [T]);
      expect(await avisar()).toBe('Nara');
      await banco.q(`update colaborador set deleted_at = now() where id = $1`, [quem.gerenteDoNorte.colaboradorId]);
      expect(await avisar()).toBeNull();
      process.env.MISTER_AVISOS_LIGADOS = '';
      expect(await avisar()).toBeNull();
    });

    it('o gerente decide só a loja dele, e nunca manda recado a si mesmo', async () => {
      await tresIguais(banco, banco.norte);
      await ligadaAoMister(banco, quem.gerenteDoNorte);
      expect((await naTela(quem.gerenteDoNorte))[0]).toMatchObject({ avisar: null, podeDecidir: true });
      expect(await naTela(quem.gerente)).toEqual([]);
      await recusaDe(decidir(quem.gerente, banco.norte, 'agora_nao'), 'MOTIVO_MUDOU');
      await recusaDe(decidir(quem.supervisora, banco.norte, 'agora_nao'), 'SO_LEITURA');
      expect(await gravadas()).toEqual([]);
      expect((await decidir(quem.gerenteDoNorte, banco.norte, 'avisada')).diz).toBe('Anotado. Em 21/01 eu conto como ficou.');
      expect(await gravadas()).toMatchObject([{ recado: false, por: 'Nara Gerente' }]);
    });

    it('"Agora não" some com ele até aparecer mais uma', async () => {
      await tresIguais(banco, banco.centro);
      const r = await decidir(quem.gerente, banco.centro, 'agora_nao');
      expect([r.diz, r.motivos[0].estado]).toEqual(['Combinado. Se aparecer mais uma, eu falo de novo.', 'quieto']);
      jest.setSystemTime(new Date(AGORA.getTime() + 3 * 3_600_000));
      expect((await naTela(quem.gerente))[0].estado).toBe('quieto');
      await banco.deFora('ifood', banco.centro, 1, 'Batata mole de novo.', ['2027-01-14', '12:30']);
      expect((await naTela(quem.gerente))[0]).toMatchObject({ estado: 'pede', notas: 4, decidido: null });
      expect((await decidir(quem.gerente, banco.centro, 'avisada')).motivos[0].estado).toBe('olhando');
      expect((await gravadas()).map((g) => [g.decisao, g.notas])).toEqual([['agora_nao', 3], ['avisada', 4]]);
    });

    it('o mesmo toque de novo já está feito; o contrário, com o motivo já decidido, mostra como ficou', async () => {
      await tresIguais(banco, banco.centro);
      await decidir(quem.gerente, banco.centro, 'avisada');
      expect((await decidir(quem.gerente, banco.centro, 'avisada')).diz).toBe('Anotado. Em 21/01 eu conto como ficou.');
      const e = await recusaDe(decidir(quem.presidente, banco.centro, 'agora_nao'), 'MOTIVO_MUDOU');
      expect((e.motivos ?? e.details?.motivos)?.[0]).toMatchObject({ estado: 'olhando' });
      expect((await gravadas()).length).toBe(1);
    });

    it('duas pessoas no mesmo instante: uma decisão só, e a segunda lê a da primeira', async () => {
      for (const outra of ['avisada', 'agora_nao'] as const) {
        await banco.limpar();
        quem = await banco.quemMexe();
        await tresIguais(banco, banco.centro);
        const m = banco.motivos();
        // As duas já leram o motivo pedindo alguém quando a primeira grava.
        const [juntos, da] = [barreira(2), m.da.bind(m)];
        let leituras = 0;
        jest.spyOn(m, 'da').mockImplementation(async (...a) => {
          const r = await da(...a);
          if ((leituras += 1) <= 2) await juntos();
          return r;
        });
        const d = { lojaId: banco.centro.id, motivo: 'murcha' as const };
        const r = await Promise.allSettled([m.decidir(quem.presidente, null, { ...d, decisao: 'avisada' }), m.decidir(quem.gerente, quem.gerente.unidadeId!, { ...d, decisao: outra })]);
        expect((await gravadas()).length).toBe(1);
        expect(r.filter((x) => x.status === 'fulfilled').length).toBe(outra === 'avisada' ? 2 : 1);
        jest.restoreAllMocks();
      }
    });

    it('a nota sem loja é da presidência, e o motivo dela não tem a quem mandar recado', async () => {
      for (const hora of ['19:00', '20:00', '21:00']) await banco.deFora('ifood', null, 2, 'A batata chegou murcha.', ['2027-01-13', hora]);
      await ligadaAoMister(banco, quem.gerente);
      expect((await naTela(quem.presidente))[0]).toMatchObject({ lojaId: null, loja: null, avisar: null, podeDecidir: true });
      expect(await naTela(quem.gerente)).toEqual([]);
      expect((await decidir(quem.presidente, null, 'avisada')).diz).toBe('Anotado. Em 21/01 eu conto como ficou.');
      expect(await gravadas()).toMatchObject([{ loja: null, recado: false }]);
    });

    it('a decisão de outra empresa não vale aqui, e a das notas que já passaram não some com o motivo', async () => {
      await tresIguais(banco, banco.centro);
      await banco.novo('avaliacao_motivo_decisao', { tenant_id: T2, unidade_id: null, motivo: 'murcha', decisao: 'agora_nao', notas: 3, dia: '2027-01-14', olhar_ate: '2027-01-21', em: AGORA.toISOString() });
      await banco.novo('avaliacao_motivo_decisao', { tenant_id: T, unidade_id: banco.centro.id, motivo: 'murcha', decisao: 'agora_nao', notas: 3, dia: '2027-01-12', olhar_ate: '2027-01-19', em: naLoja('2027-01-12', '10:00') });
      expect((await naTela(quem.presidente))[0].estado).toBe('pede');
    });

    it('desligada, nada muda', async () => {
      await tresIguais(banco, banco.centro);
      process.env.AVALIACOES_COM_RESPOSTA = '';
      try {
        await recusaDe(decidir(quem.presidente, banco.centro, 'avisada'), 'AVALIACOES_INDISPONIVEL');
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = '1';
      }
      expect(await gravadas()).toEqual([]);
    });
  });
}
