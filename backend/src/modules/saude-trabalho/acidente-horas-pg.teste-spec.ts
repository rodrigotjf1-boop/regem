import { randomUUID } from 'node:crypto';
import { type CartaoDoDia, PONTO_SEM_RELOGIO, type PontoOficialLeitura, type TipoDaBatida } from '../../common/ponto-oficial-leitura';
import { type BancoDaSaude, type LojaDoTeste } from './banco-da-saude.teste-spec';
import { horasEscritas } from './contas-do-acidente';
import { lerHorasTrabalhadas, type QuandoFoi } from './horas-do-acidente';

// QUANTO TEMPO A PESSOA JÁ TINHA TRABALHADO, contra o Postgres: as batidas do terminal, a Escala, as duas lojas, o servidor da loja que não
// falou com a nuvem e o cartão da Secullum. A conta tem a prova dela, sem banco, em `contas-do-acidente.spec.ts`. Aqui o que se prova é a
// leitura: o que não chegou inteiro vira "não sei", nunca um número menor ou maior que o de verdade.

const DIA = '2027-02-22';
const NOITE = '2027-02-23';
const instante = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

export function provaDasHoras(banco: BancoDaSaude): void {
  const { q, T } = banco;

  /** A Bia, que é da Loja Centro. */
  const bia = async (): Promise<string> => (await banco.equipeDoDesenho()).gente.bia;
  const ler = (pessoa: string, muda: Partial<QuandoFoi> = {}, ponto: PontoOficialLeitura = PONTO_SEM_RELOGIO) =>
    lerHorasTrabalhadas(banco.db, ponto, { tenantId: T, pessoaId: pessoa, lojaDoCadastro: banco.centro.id, lojaId: banco.centro.id, fuso: 'America/Sao_Paulo', dia: DIA, hora: '21:40', ...muda });
  const bateu = async (pessoa: string, dia: string, batidas: ReadonlyArray<readonly ['entrada' | 'intervalo_inicio' | 'intervalo_fim' | 'saida', string]>, loja: LojaDoTeste = banco.centro): Promise<string[]> => {
    const ids: string[] = [];
    for (const [tipo, hora] of batidas) ids.push(await banco.bateu(pessoa, loja, tipo, `${dia}T${hora}`));
    return ids;
  };
  const DO_TURNO = [['entrada', '16:02'], ['intervalo_inicio', '18:30'], ['intervalo_fim', '19:30']] as const;
  /** "4h38, entrou às 16:02, 60 de pausa", ou por que não se sabe. */
  const dizer = (h: Awaited<ReturnType<typeof ler>>): string =>
    h.sabe ? `${horasEscritas(h.minutos)}, entrou às ${new Date(h.entrouEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}, ${h.pausaMin} de pausa` : h.porque;

  describe('as horas já trabalhadas, pelo ponto do Regem', () => {
    it('o desenho dá 4h38, e a batida desconsiderada não conta', async () => {
      const pessoa = await bia();
      const [errada] = await bateu(pessoa, DIA, [['entrada', '10:00'], ...DO_TURNO, ['saida', '23:55']]);
      expect(dizer(await ler(pessoa))).toBe('incompleta');
      await banco.novo('ponto_ajuste', { tenant_id: T, colaborador_id: pessoa, data: DIA, tipo: 'desconsideracao', marcacao_id: errada, justificativa: 'Bateu sem querer' });
      expect(dizer(await ler(pessoa))).toBe('4h38, entrou às 16:02, 60 de pausa');
    });

    it('sem batida, com a saída esquecida, com uma faltando no meio ou sem a hora: não se sabe, e nunca é zero', async () => {
      const pessoa = await bia();
      expect(dizer(await ler(pessoa))).toBe('sem_batida');
      expect(dizer(await ler(pessoa, { hora: null }))).toBe('sem_hora');
      // Só bateu depois: antes da hora do acidente não há nada.
      await bateu(pessoa, DIA, [['entrada', '22:00']]);
      expect(dizer(await ler(pessoa))).toBe('sem_batida');
      // A entrada de ontem, sem a saída.
      await q(`delete from ponto_marcacao where tenant_id = $1`, [T]);
      await bateu(pessoa, '2027-02-21', [['entrada', '16:00']]);
      expect(dizer(await ler(pessoa))).toBe('sem_saida');
      await bateu(pessoa, DIA, [['intervalo_fim', '19:30']]);
      expect(dizer(await ler(pessoa))).toBe('incompleta');
    });

    it('o turno que passa da meia-noite é um só, e a hora mudada no dia vence a do turno da Escala', async () => {
      const pessoa = await bia();
      await bateu(pessoa, DIA, [['entrada', '19:00'], ['intervalo_inicio', '21:00'], ['intervalo_fim', '22:00']]);
      expect(dizer(await ler(pessoa, { dia: NOITE, hora: '01:30' }))).toBe('5h30, entrou às 19:00, 60 de pausa');

      // Saiu às 21:00 e voltou à 0:30, mais de duas horas depois: só a Escala diz que é o mesmo turno. O da loja é das 18:00 às 23:00.
      await q(`delete from ponto_marcacao where tenant_id = $1`, [T]);
      await bateu(pessoa, DIA, [['entrada', '19:00'], ['saida', '21:00']]);
      await bateu(pessoa, NOITE, [['entrada', '00:30']]);
      await banco.escala(pessoa, banco.centro, []);
      const linha = await banco.alocada(pessoa, banco.centro, DIA);
      expect(dizer(await ler(pessoa, { dia: NOITE, hora: '01:30' }))).toBe('1h00, entrou às 00:30, 0 de pausa');
      await q(`update escala_alocacao set hora_inicio_override = '19:00', hora_fim_override = '03:00' where id = $1`, [linha]);
      expect(dizer(await ler(pessoa, { dia: NOITE, hora: '01:30' }))).toBe('3h00, entrou às 19:00, 210 de pausa');
      // A linha tirada da Escala não vale mais.
      await q(`update escala_alocacao set deleted_at = now() where id = $1`, [linha]);
      expect(dizer(await ler(pessoa, { dia: NOITE, hora: '01:30' }))).toBe('1h00, entrou às 00:30, 0 de pausa');
    });

    it('quem trabalhou em duas lojas no mesmo turno tem as duas contadas', async () => {
      const pessoa = await bia();
      await bateu(pessoa, DIA, [['entrada', '16:00'], ['saida', '18:00']]);
      await bateu(pessoa, DIA, [['entrada', '18:20']], banco.norte);
      expect(dizer(await ler(pessoa, { lojaId: banco.norte.id, hora: '21:20' }))).toBe('5h00, entrou às 16:00, 20 de pausa');
    });

    it('com o servidor da loja sem falar com a nuvem desde antes do acidente, a batida pode estar lá: não se sabe', async () => {
      const pessoa = await bia();
      await bateu(pessoa, DIA, DO_TURNO);
      const servidor = async (loja: LojaDoTeste, em: Date): Promise<string> => {
        const id = await banco.novo('equipamento', { tenant_id: T, unidade_id: loja.id, nome: 'Servidor da loja', tipo: 'edge', ativo: true, token: randomUUID() });
        await q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, recebido_em) values ($1, $2, $3, $4)`, [id, T, loja.id, em.toISOString()]);
        return id;
      };
      const contato = (id: string, em: Date) => q(`update edge_status set recebido_em = $2 where equipamento_id = $1`, [id, em.toISOString()]);
      const daCentro = await servidor(banco.centro, instante(DIA, '21:39'));
      expect(dizer(await ler(pessoa))).toBe('nao_lido');
      await contato(daCentro, instante(DIA, '21:46'));
      expect(dizer(await ler(pessoa))).toBe('4h38, entrou às 16:02, 60 de pausa');
      // Aconteceu na outra loja: o servidor da loja do cadastro também tem de ter falado, porque ela pode ter batido lá antes.
      const daNorte = await servidor(banco.norte, instante(DIA, '23:00'));
      expect(dizer(await ler(pessoa, { lojaId: banco.norte.id }))).toBe('4h38, entrou às 16:02, 60 de pausa');
      await contato(daCentro, instante(DIA, '20:00'));
      expect(dizer(await ler(pessoa, { lojaId: banco.norte.id }))).toBe('nao_lido');
      await contato(daCentro, instante(DIA, '23:00'));
      await contato(daNorte, instante(DIA, '20:00'));
      expect(dizer(await ler(pessoa, { lojaId: banco.norte.id }))).toBe('nao_lido');
    });
  });

  describe('as horas já trabalhadas, pela Secullum', () => {
    const DO_CARTAO: ReadonlyArray<readonly [TipoDaBatida, string]> = [['entrada', '16:02'], ['saida_intervalo', '18:30'], ['volta', '19:30']];
    const cartao = (dia: string, lidoEm: Date | null, batidas: ReadonlyArray<readonly [TipoDaBatida, string]>): CartaoDoDia => ({
      situacao: batidas.length ? 'incompleto' : 'sem_batida', lidoEm, horas: null,
      batidas: batidas.map(([tipo, hora]) => ({ tipo, instante: hora.includes('T') ? `${hora}:00-03:00` : `${dia}T${hora}:00-03:00` })),
    });
    /** A Loja Centro bate no relógio da Secullum; a Norte, no terminal. */
    const noRelogio = (cartoes: Record<string, CartaoDoDia>, lojas: readonly string[] = [banco.centro.id]): PontoOficialLeitura => ({
      ...PONTO_SEM_RELOGIO,
      fonteDoDia: async (_t, loja) => (lojas.includes(loja) ? 'secullum' : 'regem'),
      cartaoDoDia: async (_t, _pessoa, dia) => cartoes[dia] ?? { situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null },
    });
    const ONTEM = cartao('2027-02-21', instante(NOITE, '06:00'), []);

    it('o cartão lido depois do acidente vale; o lido antes, ou o que não foi lido, não', async () => {
      const pessoa = await bia();
      const lidoEm = (em: Date | null) => ler(pessoa, {}, noRelogio({ '2027-02-21': ONTEM, [DIA]: cartao(DIA, em, DO_CARTAO) }));
      expect(dizer(await lidoEm(instante(NOITE, '06:00')))).toBe('4h38, entrou às 16:02, 60 de pausa');
      expect(dizer(await lidoEm(instante(DIA, '21:39')))).toBe('nao_lido');
      expect(dizer(await lidoEm(null))).toBe('nao_lido');
      expect(dizer(await ler(pessoa, {}, noRelogio({ '2027-02-21': ONTEM })))).toBe('nao_lido');
      // Lido, e ela não bateu: aí se sabe que não há batida.
      expect(dizer(await ler(pessoa, {}, noRelogio({ '2027-02-21': ONTEM, [DIA]: cartao(DIA, instante(NOITE, '06:00'), []) })))).toBe('sem_batida');
    });

    it('a leitura que falha é "não li", e nunca as batidas do terminal no lugar', async () => {
      const pessoa = await bia();
      await bateu(pessoa, DIA, DO_TURNO);
      const caiu = async (): Promise<never> => {
        throw new Error('a Secullum não respondeu (teste)');
      };
      expect(dizer(await ler(pessoa, {}, { ...PONTO_SEM_RELOGIO, fonteDoDia: caiu }))).toBe('nao_lido');
      expect(dizer(await ler(pessoa, {}, { ...noRelogio({}), cartaoDoDia: caiu }))).toBe('nao_lido');
    });

    it('a mesma batida no relógio e no terminal conta uma vez, e a outra loja, que é do terminal, entra na conta', async () => {
      const pessoa = await bia();
      const depois = instante(NOITE, '06:00');
      await bateu(pessoa, DIA, DO_TURNO);
      expect(dizer(await ler(pessoa, {}, noRelogio({ '2027-02-21': ONTEM, [DIA]: cartao(DIA, depois, DO_CARTAO) })))).toBe('4h38, entrou às 16:02, 60 de pausa');
      await bateu(pessoa, DIA, [['entrada', '18:20']], banco.norte);
      const nasDuas = noRelogio({ '2027-02-21': ONTEM, [DIA]: cartao(DIA, depois, [['entrada', '16:00'], ['saida', '18:00']]) });
      expect(dizer(await ler(pessoa, { lojaId: banco.norte.id, hora: '21:20' }, nasDuas))).toBe('5h00, entrou às 16:00, 20 de pausa');
    });

    it('depois da meia-noite, o cartão que vale é o do dia em que ela entrou', async () => {
      const pessoa = await bia();
      const daNoite: ReadonlyArray<readonly [TipoDaBatida, string]> = [['entrada', '19:00'], ['saida_intervalo', '21:00'], ['volta', '22:00']];
      const foi = { dia: NOITE, hora: '01:30' };
      // O cartão de hoje ainda não veio, e não faz falta: a entrada é de ontem.
      expect(dizer(await ler(pessoa, foi, noRelogio({ [DIA]: cartao(DIA, instante(NOITE, '06:00'), daNoite) })))).toBe('5h30, entrou às 19:00, 60 de pausa');
      // Falta o de ontem, e o de hoje só tem o pedaço depois da meia-noite: não se sabe.
      expect(dizer(await ler(pessoa, foi, noRelogio({ [NOITE]: cartao(NOITE, instante(NOITE, '06:00'), [['volta', '00:30']]) })))).toBe('nao_lido');
    });
  });
}
