import type { QuemMexe } from '../campanhas-com-teto/banco-das-campanhas.teste-spec';
import { AGORA, naLoja } from '../campanhas-com-teto/banco-das-campanhas.teste-spec';
import { NO_GOOGLE, NO_INSTAGRAM, PRACA_DUPLO } from '../campanhas-com-teto/semente-das-campanhas.teste-spec';
import { titulos, type Dita } from './mister-da-saude.teste-spec';
import { diz, ditas, para, semNbsp, type MisterDasCampanhasEVagas } from './mister-das-campanhas-e-vagas.teste-spec';
import { TEXTOS_DO_TOQUE_DE_CAMPANHA_E_VAGA as T_DO_TOQUE } from './mister-campanhas-vagas-toques.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DAS CAMPANHAS NO WHATSAPP DO PRESIDENTE (CV5), e o que se faz dali (chamada pela `mister-campanhas-vagas-pg.spec.ts`): a proposta que espera, a verba
// do anúncio que acaba antes e o teto que chegou. O gerente não recebe nenhum: o custo e o teto são do presidente.

const PIN = '482615';

export function provaDosAvisosDasCampanhas(mister: MisterDasCampanhasEVagas): void {
  const { b: banco } = mister;
  const { q, T } = banco;
  const as = (dia: string, hora: string): Date => new Date(naLoja(dia, hora));

  describe('os avisos das campanhas', () => {
    let quem: QuemMexe;
    beforeEach(async () => {
      quem = await banco.quemMexe();
      await mister.ligar(quem.presidente, 'presidente');
      await mister.ligar(quem.gerente, 'gerente');
      await banco.comPin(quem.presidente, PIN);
      await banco.comTeto(30000);
      await mister.semente.modelo();
    });
    const aTercaDoRegem = async (): Promise<void> => {
      const { semente: s, pratos, campanhas } = mister;
      pratos.push(PRACA_DUPLO(await s.produto('Praça Duplo')));
      await s.aTercaFraca();
      await s.gente(222);
      await campanhas.montar.olhar(T, AGORA.getTime());
    };
    const abertos = async (): Promise<string[]> => (await q(`select tipo from mister_aviso where tenant_id = $1 and situacao = 'aberto' order by tipo`, [T])).map((l) => l.tipo as string);
    const situacao = async (): Promise<string> => (await q(`select situacao from campanha_proposta where tenant_id = $1`, [T]))[0].situacao;

    it('a terça fraca: uma vez só, com o custo e o que digitar; "Ver a mensagem" mostra, e o "enviar 1" abre a página do PIN', async () => {
      await aTercaDoRegem();
      const saiu = await mister.volta(AGORA);
      expect(para(saiu, 'gerente')).toEqual([]);
      const [aviso, ...mais] = para(saiu, 'presidente');
      expect([mais, titulos(aviso)]).toEqual([[], ['Ver a mensagem', 'Agora não']]);
      expect(semNbsp(aviso.texto)).toContain(
        'Há 6 semanas, a terça da Loja Centro vende 35% menos que a segunda, a quarta e a quinta. Para 200 pessoas, amanhã, terça, 13/04, às 17:30, na Loja Centro. Custa R$ 64,34. Ela se paga com 6 pedidos a mais.\n\nPara mandar, escreva *enviar 1*. Depois vem o seu PIN.',
      );
      expect(await mister.volta(as('2027-04-12', '10:01'))).toEqual([]);

      const [mostrada] = await mister.toca(quem.presidente, aviso, 'Ver a mensagem');
      expect(semNbsp(mostrada.texto)).toMatch(/^\*Campanha nº 1: A terça fraca\*\n\n.*Terça tem Praça Duplo por R\$ 29,90\./s);
      expect([await situacao(), await banco.propostas()]).toEqual(['esperando', []]);
      const [link] = await mister.escreve(quem.presidente, 'enviar 1');
      expect(ditas(await mister.digitaOPin(link, PIN))[1]).toMatch(/^✅ Feito às/);
      // Mandada, o aviso fecha calado, e o botão velho diz que ela saiu dos avisos.
      expect(await mister.volta(as('2027-04-12', '10:03'))).toEqual([]);
      expect([await abertos(), await situacao()]).toEqual([[], 'marcada']);
      expect(ditas(await mister.toca(quem.presidente, aviso, 'Ver a mensagem'))[0]).toMatch(/^Isto saiu dos avisos/);
    });

    it('do próprio aviso, "enviar 1" já abre a página, sem precisar ver a mensagem antes: ela vem inteira ali', async () => {
      await aTercaDoRegem();
      await mister.volta(AGORA);
      const [link] = await mister.escreve(quem.presidente, 'enviar 1');
      expect([semNbsp(link.texto), !!link.link]).toEqual([expect.stringContaining('"Terça tem Praça Duplo por R$ 29,90. É só pedir no nosso cardápio."'), true]);
      expect(await situacao()).toBe('esperando');
    });

    it('"Agora não": ela não sai, ele diz quando pode voltar, e o aviso fecha calado; o gerente não usa o botão', async () => {
      await aTercaDoRegem();
      const [aviso] = para(await mister.volta(AGORA), 'presidente');
      expect(ditas(await mister.toca(quem.gerente, aviso, 'Agora não'))).toEqual([T_DO_TOQUE.naoESeu]);
      expect(await situacao()).toBe('esperando');
      expect(ditas(await mister.toca(quem.presidente, aviso, 'Agora não'))[0]).toMatch(/^Certo, ela não sai\. Não proponho essa de novo antes de \d\d\/\d\d(\/\d{4})?\.$/);
      expect(await situacao()).toBe('dispensada');
      expect([await mister.volta(as('2027-04-12', '10:02')), await abertos()]).toEqual([[], []]);
    });

    it('de madrugada não fala, e a que o presidente escreveu ele já conhece', async () => {
      await mister.semente.gente(30);
      await mister.campanhas.decidir.pedirNova(quem.presidente, null, { pedido: '00000000-0000-4000-8000-000000000001', texto: 'Quinta tem costela no bafo.', lojaId: null }, AGORA.getTime());
      expect(await mister.volta(AGORA)).toEqual([]);
      await aTercaDoRegem();
      expect(await mister.volta(as('2027-04-13', '05:00'))).toEqual([]);
      expect(para(await mister.volta(as('2027-04-13', '09:05')), 'presidente')).toHaveLength(1);
    });

    it('a verba do anúncio que acaba antes: quanto custou cada pedido e o que ele faria; quem muda é a pessoa, no Liame', async () => {
      await banco.comOLiame();
      await mister.semente.doLiame(banco.centro, [NO_INSTAGRAM, NO_GOOGLE]);
      const saiu = await mister.volta(AGORA);
      expect(para(saiu, 'gerente')).toEqual([]);
      const [aviso, ...mais] = para(saiu, 'presidente');
      expect([mais, titulos(aviso)]).toEqual([[], ['Abrir no Liame', 'Ver a conta', 'Me lembra amanhã']]);
      expect(semNbsp(aviso.texto)).toMatch(/A verba do anúncio "Praça Duplo, no Instagram" acaba n[ao] .*Na Loja Centro, era para durar até sexta, 30\/04\. .*R\$ 15,00.*Quem muda a verba e a imagem, ou pausa, é você, no Liame\./s);
      const [noLiame] = await mister.toca(quem.presidente, aviso, 'Abrir no Liame');
      expect([noLiame.texto, noLiame.link?.url]).toEqual([T_DO_TOQUE.noLiame, 'https://liame.example/plano']);
      expect(ditas(await mister.toca(quem.presidente, aviso, 'Ver a conta'))[0]).toMatch(/^Está em /);
      expect(ditas(await mister.toca(quem.presidente, aviso, 'Me lembra amanhã'))[0]).toMatch(/amanhã, às 09:30/);
      // O mesmo anúncio não volta a falar sozinho.
      expect(await mister.volta(as('2027-04-12', '10:40'))).toEqual([]);
      expect(await abertos()).toEqual(['anuncio_verba']);
    });

    it('o teto chegou: um aviso, sem o valor e sem botão que mande', async () => {
      await q(`update campanha_teto_mes set usado_dm = teto_dm, chegou_em = $2 where tenant_id = $1`, [T, AGORA]);
      const saiu = await mister.volta(AGORA);
      expect([para(saiu, 'gerente'), saiu.length, titulos(saiu[0]), saiu[0].texto.includes('R$')]).toEqual([[], 1, [], false]);
      const d: Dita = saiu[0];
      expect(d.texto).toContain('O teto das campanhas de abril chegou');
      await mister.escreve(quem.presidente, 'e agora?', diz('Nada sai até o dia 1º.'));
      expect(JSON.stringify(mister.pedidos)).toContain('O teto se muda na tela, pelo presidente, com o PIN. Por aqui, não.');
    });
  });
}
