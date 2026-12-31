import { ChatIfoodService } from '../../atendimento/chat-ifood.service';
import { AGORA, recusaDe, type BancoDasAvaliacoes, type QuemMexe } from '../banco-das-avaliacoes.teste-spec';
import { GoogleLeituraRotina } from '../google/google-leitura.rotina';
import { Pecas } from '../pecas-da-resposta.teste-spec';
import { comLimite, LIMITE, PecasDaDesculpa } from '../problemas/cenario-dos-problemas.teste-spec';
import { AjustesDasAvaliacoesService } from './ajustes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AJUSTES DAS AVALIAÇÕES E DOS CLIENTES, contra o banco: o que nasce ligado, o que cada um muda de verdade, dois presidentes ao mesmo tempo e
// a leitura do iFood, que é o mesmo ajuste do Atendimento.

const PERFIL = 'accounts/11/locations/21';
const DE_FABRICA = { lerIfood: null, lerGoogle: true, avisarAte: 2, tom: 'proximo', quemManda: 'gerente', soConversaAberta: true, resumoSemanal: true };

export function provaDosAjustes(banco: BancoDasAvaliacoes): void {
  const { T } = banco;
  let quem: QuemMexe;
  let pecas: PecasDaDesculpa;
  let s: AjustesDasAvaliacoesService;
  const linha = async (): Promise<any> => (await banco.q(`select * from avaliacao_ajuste where tenant_id = $1`, [T]))[0];

  describe('os ajustes', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      pecas = new PecasDaDesculpa(banco);
      s = new AjustesDasAvaliacoesService(banco.db, banco.auditoria(), pecas.problemas);
    });

    it('sem ninguém ter escolhido, valem os de fábrica; o limite vem vazio, com a sugestão, e nada é gravado', async () => {
      const a = await s.ler(quem.presidente);
      expect(a.valores).toEqual(DE_FABRICA);
      expect([a.limite, a.varias, a.googleNoAr]).toMatchObject([{ definido: false, valores: null, versao: 0, sugerido: LIMITE }, true, false]);
      expect(await linha()).toBeUndefined();
      for (const u of [quem.gerente, quem.supervisora]) {
        await recusaDe(s.ler(u), 'SO_PRESIDENTE');
        await recusaDe(s.salvar(u, { tom: 'formal' }), 'SO_PRESIDENTE');
      }
      expect(await linha()).toBeUndefined();
    });

    it('só o que veio muda; o limite continua; igual ao que já valia não grava nem vai à trilha', async () => {
      await comLimite(banco);
      const a = await s.salvar(quem.presidente, { tom: 'formal', avisarAte: 5 });
      expect(a.valores).toEqual({ ...DE_FABRICA, tom: 'formal', avisarAte: 5 });
      expect([a.limite, (await linha()).versao]).toMatchObject([{ definido: true, valores: LIMITE, versao: 2 }, 2]);
      await s.salvar(quem.presidente, { tom: 'formal' });
      expect((await linha()).versao).toBe(2);
      expect((await banco.trilha('avaliacao_ajustes_mudados', quem.presidente)).map((x: any) => x.detalhe)).toEqual([{ de: { tom: 'proximo', avisarAte: 2 }, para: { tom: 'formal', avisarAte: 5 } }]);
      await recusaDe(s.salvar(quem.presidente, {}), 'CORPO_INVALIDO');
    });

    it('dois presidentes salvando ao mesmo tempo, cada um com um ajuste: valem os dois', async () => {
      const outro = await banco.usuario(T, 'Pedro Presidente', 'presidente', null);
      await Promise.all([s.salvar(quem.presidente, { quemManda: 'presidente' }), s.salvar(outro, { soConversaAberta: false })]);
      expect(await linha()).toMatchObject({ quem_manda: 'presidente', so_conversa_aberta: false, tom: 'proximo', versao: 2 });
    });

    it('ler as do iFood é o mesmo ajuste do Atendimento, sem mexer no resto da integração; sem o iFood ligado, recusa e nada muda', async () => {
      await recusaDe(s.salvar(quem.presidente, { lerIfood: true, tom: 'formal' }), 'SEM_IFOOD');
      expect((await s.ler(quem.presidente)).valores).toEqual(DE_FABRICA);
      await banco.novo('integracao', { tenant_id: T, unidade_id: banco.centro.id, canal: 'ifood', ativo: true, client_id: 'cliente-do-teste', config: JSON.stringify({ token: 'x', atendimentoIfood: { chat: false } }) });
      expect((await s.ler(quem.presidente)).valores.lerIfood).toBe(false);
      expect((await s.salvar(quem.presidente, { lerIfood: true })).valores.lerIfood).toBe(true);
      const [{ config }] = await banco.q(`select config from integracao where tenant_id = $1`, [T]);
      expect(config).toEqual({ token: 'x', atendimentoIfood: { chat: false, avaliacoes: true } });
      expect((await new ChatIfoodService(banco.db).ajustes(T)).ajusteIfood).toMatchObject({ chat: false, avaliacoes: true });
      // Só a do iFood mudou: a linha dos outros ajustes não andou.
      expect((await linha()).versao).toBe(0);
    });

    describe('com o Google ligado', () => {
      afterEach(() => {
        for (const k of ['GOOGLE_AVALIACOES', 'GOOGLE_AVALIACOES_CLIENT_ID', 'GOOGLE_AVALIACOES_CLIENT_SECRET']) delete process.env[k];
      });

      it('desligar a leitura para de ler, e a tela diz; ligada de novo, volta a ler', async () => {
        const p = new Pecas(banco);
        await p.googleLigado(banco.centro, PERFIL);
        const rotina = new GoogleLeituraRotina(banco.db, p.ligacao);
        const parada = async () => (await p.avaliacoes.tela(quem.presidente, null)).leituras.google.parada;
        expect([await rotina.volta(AGORA.getTime(), T), await parada()]).toEqual([{ lidas: 1 }, false]);
        await s.salvar(quem.presidente, { lerGoogle: false });
        await banco.q(`update avaliacao_google set tentada_em = null, falha = 'fora' where tenant_id = $1`, [T]);
        expect([await rotina.volta(AGORA.getTime(), T), await parada(), await p.avaliacoes.lerDeNovo(quem.presidente, null, 'google')]).toEqual([{ lidas: 0 }, true, { vaiLer: false }]);
        await s.salvar(quem.presidente, { lerGoogle: true });
        expect([await rotina.volta(AGORA.getTime(), T), await parada()]).toEqual([{ lidas: 1 }, false]);
      });
    });

    it('o tom formal chega à IA e ao obrigado que não passa por ela; o próximo é o pedido de sempre', async () => {
      const p = new Pecas(banco);
      const [ontem, id] = [['2027-01-13', '21:00'] as [string, string], async (nota: number, texto: string | null) => banco.deFora('ifood', banco.centro, nota, texto, ontem)];
      await id(2, 'Demorou demais.');
      await p.rotina.volta(AGORA.getTime(), T);
      await s.salvar(quem.presidente, { tom: 'formal' });
      await id(2, 'Veio frio.');
      const soNota = await p.doGoogle(banco.centro, 5, null, ontem);
      await p.rotina.volta(AGORA.getTime() + 60_000, T);
      expect(p.ia.pedidos.map((x: any) => /TOM: formal/.test(String(x.system)))).toEqual([false, true]);
      expect((await banco.linhaDe(soNota)).proposta).toBe('Agradecemos a avaliação. Será um prazer atender de novo.');
    });
  });
}
