import { randomUUID } from 'node:crypto';
import type { Licenca } from '../campanhas-com-teto/teto.service';
import { VagasController } from '../vagas/vagas.controller';
import { AGORA, MES, naLoja, recusaDe, type BancoDasVagas, type Desenho } from './banco-das-vagas.teste-spec';
import { pecasDasVagas, type ComoMontar, type PecasDasVagas } from './pecas-das-vagas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DA VAGA AO BANCO DE TALENTOS: a Meta cobra como marketing, e por isso ele disputa os mesmos reais das campanhas e das automáticas.

const PIN = '482615';
/** Quanto custa uma mensagem de marketing, em décimos de milésimo de real. */
const UMA = 3217;

export function provaDoAvisoAoBanco(banco: BancoDasVagas): void {
  const { T } = banco;
  let p: PecasDasVagas;
  let d: Desenho;
  const montar = (o: ComoMontar = {}) => (p = pecasDasVagas(banco, o));
  const preparar = (u = d.presidente, vaga = d.chapa) => p.banco.preparar(u, null, vaga, AGORA);
  const mandar = (o: Partial<{ pessoas: number; frase: string; pin: string }> = {}, u = d.presidente) =>
    p.banco.mandar(u, null, d.chapa, { pessoas: 3, frase: `enviar ${o.pessoas ?? 3}`, pin: PIN, ...o }, AGORA);
  const erros = async () => Number((await banco.q(`select coalesce(sum(erros), 0)::int as n from campanha_pin where tenant_id = $1`, [T]))[0].n);
  const fila = (): Promise<{ situacao: string; motivo: string | null }[]> => banco.q(`select situacao, motivo from vaga_aviso where tenant_id = $1 order by criado_em, id`, [T]);
  /** Manda o próximo da fila, com o intervalo entre dois já passado. */
  const proximo = async () => {
    await banco.q(`update vaga_aviso set enviado_em = enviado_em - interval '1 minute' where tenant_id = $1 and enviado_em is not null`, [T]);
    return p.avisos.mandarUm(T, AGORA);
  };
  const modelo = () => banco.novo('whatsapp_template', { tenant_id: T, nome: 'vaga_aberta', idioma: 'pt_BR', corpo: 'Oi, {{1}}!', status: 'aprovado' });

  describe('avisar o banco de talentos', () => {
    beforeEach(async () => {
      montar();
      d = await banco.desenho({ fichas: false });
      await banco.comPin(d.presidente, PIN);
      await banco.comTeto(30000);
      await modelo();
    });

    it('as 34 pessoas do desenho: quanto custa, quanto cabe, e só saem com "enviar", o número e o PIN', async () => {
      await banco.noBanco(34);
      await banco.noBanco(2, 'chapa', banco.centro, { comunicacao_aceita_em: null });
      expect((await p.telas.tela(d.presidente, null)).vagas[0].banco).toBe(34);
      expect(await preparar()).toMatchObject({ pessoas: 34, naFila: 0, custoCentavos: 1094, livreCentavos: 30000, motivo: null, frase: 'enviar 34', pin: expect.any(Object) });
      expect(await mandar({ pessoas: 34 })).toEqual({ entraram: 34 });
      expect(await fila()).toEqual(Array(34).fill({ situacao: 'na_fila', motivo: null }));
      // O toque repetido da rede diz o mesmo, não põe ninguém de novo e nem olha o PIN.
      expect(await mandar({ pessoas: 34, pin: '111111' })).toEqual({ entraram: 34 });
      expect([(await fila()).length, await erros(), p.avisados]).toEqual([34, 0, []]);
      expect(await preparar()).toMatchObject({ pessoas: 0, naFila: 34, custoCentavos: 0 });
      const trilha = await banco.q(`select detalhe from audit_log where tenant_id = $1 and acao = 'vagas_avisou_o_banco'`, [T]);
      expect(trilha[0].detalhe).toMatchObject({ pessoas: 34, funcao: 'chapa', custo: 'R$\u00a010,94' });
      expect(JSON.stringify(trilha)).not.toContain(PIN);
    });

    it('cada envio gasta do teto do mês, aparece nele pelo nome, e não conta como oferta', async () => {
      await banco.noBanco(3);
      await mandar();
      expect([await proximo(), await proximo(), await proximo(), await proximo()]).toEqual(['enviado', 'enviado', 'enviado', null]);
      expect(p.avisados).toHaveLength(3);
      expect(await banco.mes()).toMatchObject({ usado: 3 * UMA, marcado: 0 });
      expect((await p.teto.lerMes(banco.db, T, MES))!.saiu).toEqual([expect.objectContaining({ nome: 'Aviso de vaga aberta', mensagens: 3 })]);
      expect(await banco.q(`select count(*) filter (where oferta)::int as ofertas, count(*)::int as n from campanha_gasto where tenant_id = $1`, [T])).toEqual([{ ofertas: 0, n: 3 }]);
      // Quem foi avisada há menos de 30 dias não entra de novo.
      await banco.q(`update candidato_evento set criado_em = $2 where tenant_id = $1 and de = 'aviso_vaga' or tenant_id = $1 and tipo = 'comunicacao'`, [T, naLoja('2027-04-11', '10:00')]);
      expect(await preparar()).toMatchObject({ pessoas: 0, naFila: 0 });
      await recusaDe(mandar({ pessoas: 0, frase: 'enviar 0' }), 'NINGUEM_PARA_AVISAR');
    });

    it('a automática, a campanha e o aviso disputam os últimos reais ao mesmo tempo: um sai, os outros não', async () => {
      await banco.noBanco(1);
      await mandar({ pessoas: 1 });
      await banco.comTeto(1000);
      for (let i = 0; i < 30; i++) await p.teto.gastar(banco.mensagem(), AGORA);
      const c = await banco.campanha([banco.telefone()]);
      const fins = await banco.cruzando<unknown>(`select 1 as ok from campanha_teto_mes where tenant_id = $1 and mes = $2 for update`, [T, MES], [
        () => p.avisos.mandarUm(T, AGORA),
        () => p.teto.gastar(banco.mensagem(), AGORA),
        () => p.teto.gastar(banco.mensagem({ origem: 'campanha', campanhaId: c.id, envioId: c.envios[0], tipo: 'campanha' }), AGORA),
      ]);
      const [aviso, automatica, campanha] = fins.map((f) => (f as PromiseFulfilledResult<unknown>).value);
      const sairam = [aviso === 'enviado', (automatica as Licenca).pode, (campanha as Licenca).pode];
      expect(sairam.filter(Boolean)).toHaveLength(1);
      expect(p.avisados).toHaveLength(aviso === 'enviado' ? 1 : 0);
      expect((await banco.mes())!.usado).toBe(31 * UMA);
      if (aviso !== 'enviado') expect(await fila()).toEqual([{ situacao: 'nao_enviado', motivo: 'o teto do mês das campanhas chegou' }]);
    });

    it('com o teto no fim, o que está na fila não sai, e a campanha seguinte também não', async () => {
      await banco.noBanco(2);
      await mandar({ pessoas: 2 });
      await banco.q(`update campanha_teto_mes set usado_dm = teto_dm - $2 where tenant_id = $1`, [T, UMA]);
      expect([await proximo(), await proximo()]).toEqual(['enviado', 'nao_enviado']);
      expect(p.avisados).toHaveLength(1);
      expect(await p.teto.gastar(banco.mensagem(), AGORA)).toEqual({ pode: false, motivo: 'teto' });
    });

    it('quem pediu SAIR entre o aviso e o envio não recebe, e nada é cobrado por ela', async () => {
      const [a, b, c] = await banco.noBanco(3);
      await mandar();
      await banco.q(`update candidato set comunicacao_cancelada_em = now() where id = $1`, [a]);
      const [{ telefone }] = await banco.q(`select telefone from candidato where id = $1`, [b]);
      await banco.novo('marketing_optout', { tenant_id: T, telefone: `55${telefone}` });
      for (let i = 0; i < 3; i++) await proximo();
      const [{ telefone: daTerceira }] = await banco.q(`select telefone from candidato where id = $1`, [c]);
      expect(p.avisados.map((x) => x.para)).toEqual([`55${daTerceira}`]);
      expect((await banco.mes())!.usado).toBe(UMA);
      expect((await fila()).map((f) => f.situacao).sort()).toEqual(['enviado', 'nao_enviado', 'nao_enviado']);
    });

    it('a recusa do WhatsApp devolve o valor; a falha sem resposta não, porque a mensagem pode ter saído', async () => {
      await banco.noBanco(2);
      await mandar({ pessoas: 2 });
      montar({ falhaDoAviso: () => new Error('WhatsApp recusou (400)') });
      expect([await proximo(), (await banco.mes())!.usado]).toEqual(['nao_enviado', 0]);
      montar({ falhaDoAviso: () => new Error('WhatsApp não respondeu (sem resposta)') });
      expect([await proximo(), (await banco.mes())!.usado]).toEqual(['nao_enviado', UMA]);
    });

    it('o que já tinha saído no mês entra na conta quando o presidente escolhe o teto, uma vez só; o do QR Code não custa', async () => {
      const [a, b, c] = await banco.noBanco(3);
      const linha = (candidato: string, wamid: string | null, quando: string) =>
        banco.novo('vaga_aviso', { tenant_id: T, unidade_id: banco.centro.id, candidato_id: candidato, funcao: 'chapa', telefone: banco.telefone(), situacao: 'enviado', wamid, enviado_em: quando });
      await linha(a, 'wamid.1', naLoja('2027-04-03', '10:00'));
      await linha(b, null, naLoja('2027-04-03', '10:05'));
      await linha(c, 'wamid.2', naLoja('2027-03-30', '10:00'));
      for (let i = 0; i < 2; i++) {
        await banco.db.transaction((tx: any) => p.teto.contarOQueJaExiste(tx, T, MES));
        expect(await banco.mes()).toMatchObject({ usado: UMA });
      }
      expect((await p.teto.lerMes(banco.db, T, MES))!.saiu).toEqual(expect.arrayContaining([expect.objectContaining({ nome: 'Aviso de vaga aberta' })]));
    });

    it('sem o teto escolhido, e pela conexão por QR Code, o aviso sai como sempre saiu', async () => {
      await banco.noBanco(2);
      await banco.q(`update campanha_teto set teto_centavos = null where tenant_id = $1`, [T]);
      expect(await preparar()).toMatchObject({ pessoas: 2, custoCentavos: 64, livreCentavos: null });
      await mandar({ pessoas: 2 });
      expect(await proximo()).toBe('enviado');
      await banco.comTeto(30000);
      montar({ marketing: 'evolution' });
      expect(await proximo()).toBe('enviado');
      expect([p.avisados[0].texto, await banco.mes()]).toEqual([expect.stringContaining('Chapa'), expect.objectContaining({ usado: 0 })]);
      // O histórico da ficha leva a hora do banco, e a conta lê a do teste: a data do aviso é a de hoje no teste. Os dois avisados agora ficam
      // de fora por 30 dias (sem isto, o teste contava os três até março de 2027, e reprovava sozinho depois).
      await banco.q(`update candidato_evento set criado_em = $2 where tenant_id = $1 and tipo = 'comunicacao'`, [T, AGORA]);
      await banco.noBanco(1);
      expect(await preparar()).toMatchObject({ pessoas: 1, custoCentavos: 0, motivo: null });
    });

    describe('o que impede, sem gastar o PIN', () => {
      const recusada = async (code: string, o: Parameters<typeof mandar>[0] = {}, u = d.presidente) => {
        const e = await recusaDe(mandar({ pin: '111111', ...o }, u), code);
        expect([await erros(), await fila()]).toEqual([0, []]);
        return e;
      };
      it('a frase, o número que mudou, o teto que não alcança e a loja sem o número de marketing', async () => {
        await banco.noBanco(3);
        for (const frase of ['enviar', '3', 'enviar 30', 'mandar 3']) expect((await recusada('FRASE', { frase })).message).toBe('Escreva "enviar 3" para mandar.');
        expect((await recusada('BANCO_MUDOU', { pessoas: 4 })).details).toEqual({ pessoas: 3 });
        await banco.q(`update campanha_teto_mes set usado_dm = teto_dm - $2 where tenant_id = $1`, [T, UMA]);
        expect((await recusada('TETO_DO_MES')).message).toBe('Este aviso custa R$\u00a00,97, e no teto do mês ainda cabem R$\u00a00,32.');
        montar({ marketing: null });
        await recusada('SEM_NUMERO');
      });
      it('o gerente não vê o custo nem manda, e a porta antiga do aviso manda para a vaga', async () => {
        await banco.noBanco(3);
        await recusada('SO_PRESIDENTE', {}, d.gerente);
        await recusaDe(p.banco.preparar(d.gerente, banco.centro.id, d.chapa, AGORA), 'SO_PRESIDENTE');
        const enfileirar = jest.fn(async () => ({ entraram: 1 }));
        const porta = Object.assign(Object.create(VagasController.prototype), { aviso: { enfileirar } }) as VagasController;
        expect(() => porta.avisarPeloMarketing(d.gerente, banco.centro.id, { funcao: 'chapa' })).toThrow('Avise o banco de talentos pela vaga aberta');
        delete process.env.VAGAS_EM_ORDEM;
        await porta.avisarPeloMarketing(d.gerente, banco.centro.id, { funcao: 'chapa' });
        expect(enfileirar).toHaveBeenCalledTimes(1);
        await recusaDe(preparar(), 'VAGAS_EM_ORDEM_INDISPONIVEL');
      });
      it('o PIN errado conta a tentativa e ninguém é avisado', async () => {
        await banco.noBanco(3);
        const e = await recusaDe(mandar({ pin: '111111' }), 'PIN_ERRADO');
        expect([e.message, await erros(), await fila()]).toEqual(['PIN incorreto. Restam 4 tentativas.', 1, []]);
        expect(await mandar()).toEqual({ entraram: 3 });
      });
    });

    it('a vaga que fechou com gente na fila: o resto não sai', async () => {
      await banco.noBanco(2);
      await mandar({ pessoas: 2 });
      expect(await proximo()).toBe('enviado');
      const [v] = (await p.telas.tela(d.presidente, null)).vagas;
      await p.abertas.fechar(d.presidente, null, d.chapa, { versao: v.versao });
      expect([await proximo(), p.avisados.length, (await banco.mes())!.usado]).toEqual(['nao_enviado', 1, UMA]);
    });

    it('o aviso de outra empresa não gasta o teto desta', async () => {
      await banco.comTeto(1000, { t: banco.T2 });
      await p.teto.gastar(banco.mensagem({ tenantId: banco.T2, tipo: 'vaga_aberta', oferta: false, envioId: randomUUID() }), AGORA);
      expect([(await banco.mes())!.usado, (await banco.mes(MES, banco.T2))!.usado]).toEqual([0, UMA]);
    });
  });
}
