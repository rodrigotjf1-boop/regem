import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { AGORA, naLoja, type LojaDoTeste, type QuemMexe } from '../campanhas-com-teto/banco-das-campanhas.teste-spec';
import { PRACA_DUPLO, type Gente } from '../campanhas-com-teto/semente-das-campanhas.teste-spec';
import { FERRAMENTA_DAS_CAMPANHAS, FERRAMENTA_DE_MANDAR_CAMPANHA } from './mister-campanhas-ferramentas';
import { TEXTOS_DA_CAMPANHA } from './mister-campanhas';
import { titulos, type Dita, type Passo } from './mister-da-saude.teste-spec';
import { TEXTOS_DO_LINK } from './mister-procedimentos';
import { diz, ditas, semNbsp, type MisterDasCampanhasEVagas } from './mister-das-campanhas-e-vagas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CAMPANHAS COM TETO NA CONVERSA COM O MISTER (CV5), da mensagem que chega à que sai (chamada pela `mister-campanhas-vagas-pg.spec.ts`). O que não pode
// falhar: nada sai sem "enviar", o número e o PIN; nunca passa do teto; quem pediu para sair não recebe; e o gerente não recebe o que é do presidente.

const PIN = '482615';
const TEXTO = 'Terça tem Praça Duplo por R$ 29,90. É só pedir no nosso cardápio.';
const PRONTA = diz('Está pronta para você conferir.');

export function provaDasCampanhasNaConversa(mister: MisterDasCampanhasEVagas): void {
  const { b: banco } = mister;
  const { q, T } = banco;
  const agora = AGORA.getTime();

  const le = (sobreCampanhas = 'propostas', qualCampanha = ''): Passo => ({ usa: FERRAMENTA_DAS_CAMPANHAS, com: { sobreCampanhas, qualCampanha, loja: '' } });
  const ver = (qualCampanha = ''): Passo => ({ usa: FERRAMENTA_DE_MANDAR_CAMPANHA, com: { qualCampanha, loja: '' } });
  const escrever = (textoDaCampanha: string): Passo => ({ usa: 'propor_acao', com: { acao: 'escrever_campanha', textoDaCampanha, loja: '' } });
  const oQueLeu = (): string => semNbsp(JSON.stringify(mister.oQueAIaLeu()));

  describe('as campanhas na conversa com o Mister', () => {
    let quem: QuemMexe;
    /** O presidente com o PIN, o teto e o modelo aprovado. */
    beforeEach(async () => {
      quem = await banco.quemMexe();
      await mister.ligar(quem.presidente, 'presidente');
      await mister.ligar(quem.gerente, 'gerente');
      await banco.comPin(quem.presidente, PIN);
      await banco.comTeto(30000);
      await mister.semente.modelo();
    });

    const escrita = async (texto = TEXTO, loja: LojaDoTeste | null = null, quando = agora): Promise<string> =>
      (await mister.campanhas.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto, lojaId: loja?.id ?? null }, quando)).id;
    /** A terça fraca do desenho, proposta pelo Regem, com 200 que recebem e 22 que ficam sem. */
    const aTercaDoRegem = async (): Promise<Gente[]> => {
      const { semente: s, pratos, campanhas } = mister;
      pratos.push(PRACA_DUPLO(await s.produto('Praça Duplo')));
      await s.aTercaFraca();
      const gente = await s.gente(222);
      expect(await campanhas.montar.olhar(T, agora)).toMatchObject({ criadas: 1 });
      return gente;
    };
    const situacoes = async (): Promise<string[]> => (await q(`select situacao from campanha_proposta where tenant_id = $1 order by numero`, [T])).map((l) => l.situacao as string);
    const envios = (): Promise<Array<{ telefone: string; status: string }>> => q(`select telefone, status from campanha_envio where tenant_id = $1 order by telefone`, [T]);
    const nadaSaiu = async () => expect([await situacoes(), await envios(), (await banco.mes())?.marcado]).toEqual([['esperando'], [], 0]);
    /** Mostra a campanha, digita a frase que veio nela e devolve a mensagem com o link do PIN. */
    const enviar = async (qual = ''): Promise<Dita> => {
      const [, mostrada] = await mister.escreve(quem.presidente, 'manda essa', ver(qual), PRONTA);
      const frase = /escreva \*(enviar \d+)\*/.exec(mostrada?.texto ?? '')?.[1];
      if (!frase) throw new Error(`sem a frase de mandar: ${mostrada?.texto}`);
      return (await mister.escreve(quem.presidente, frase))[0];
    };

    describe('o que cada um lê', () => {
      it('o presidente recebe o teto, o custo e em quantos pedidos se paga; o gerente, as da loja dele, sem um valor sequer; a outra empresa, nada', async () => {
        await aTercaDoRegem();
        await mister.escreve(quem.presidente, 'tem campanha para mandar?', le(), diz('Tem a da terça.'));
        const doPresidente = oQueLeu();
        for (const t of ['R$ 300,00', 'R$ 64,34', '200 pessoas', 'A terça fraca', 'vende 35% menos']) expect(doPresidente).toContain(t);
        await mister.escreve(quem.presidente, 'e a da terça?', le('propostas', 'terça'), diz('Ela se paga com 6 pedidos.'));
        expect(mister.oQueAIaLeu()).toMatchObject({ sePagaCom: '6 pedidos a mais', quemRecebe: { recebem: '200 pessoas' } });

        for (const passo of [le(), le('propostas', 'terça'), le('resultados')]) {
          await mister.escreve(quem.gerente, 'e as campanhas?', passo, diz('Vou olhar.'));
          expect(oQueLeu()).toContain('são só do presidente');
          // O preço que o cliente lê na mensagem é do cardápio, e não do teto.
          expect(oQueLeu().replaceAll('R$ 29,90', '')).not.toMatch(/R\$|se paga/);
        }
        await mister.escreve(quem.gerente, 'o anúncio está valendo?', le('anuncio'), diz('Isso é com o presidente.'));
        expect(oQueLeu()).toContain('só do presidente');

        const deFora = await mister.ligar(await banco.usuario(banco.T2, 'Vera Vizinha', 'presidente', null), 'vizinha');
        await mister.escreve(deFora, 'tem campanha?', le('propostas', 'terça'), diz('Nenhuma por aqui.'));
        expect(oQueLeu()).not.toMatch(/A terça fraca|R\$ 64,34|R\$ 300,00/);
        // Perguntar não deixa nada esperando.
        expect(await banco.propostas()).toEqual([]);
      });

      it('o gerente vê só as da loja dele, e o que não tem Marketing no perfil não vê nenhuma', async () => {
        await mister.semente.gente(30);
        await escrita('A batata grande está em dobro na quinta.', banco.norte);
        await mister.escreve(quem.gerente, 'tem campanha?', le(), diz('Nenhuma.'));
        expect(oQueLeu()).not.toContain('batata');
        await banco.comPerfil(quem.gerente, { delivery: false });
        await mister.escreve(quem.gerente, 'tem campanha?', le(), diz('O seu perfil não vê.'));
        expect(oQueLeu()).toContain(TEXTOS_DA_CAMPANHA.semAcesso);
      });

      it('desligada: as ferramentas não são oferecidas, e "enviar 1" segue como pergunta', async () => {
        await mister.semente.gente(30);
        await escrita();
        await mister.escreve(quem.presidente, 'tem campanha?', diz('Olhe na tela.'));
        expect(mister.oferecidas()).toEqual(expect.arrayContaining([FERRAMENTA_DAS_CAMPANHAS, FERRAMENTA_DE_MANDAR_CAMPANHA]));
        const [, mostrada] = await mister.escreve(quem.presidente, 'mostra', ver(), PRONTA);
        expect(mostrada.texto).toContain('*enviar 1*');
        process.env.CAMPANHAS_COM_TETO = '0';
        try {
          expect(ditas(await mister.escreve(quem.presidente, 'enviar 1', diz('Não entendi.')))).toEqual(['Não entendi.']);
          expect(mister.oferecidas().filter((n) => n === FERRAMENTA_DAS_CAMPANHAS || n === FERRAMENTA_DE_MANDAR_CAMPANHA)).toEqual([]);
        } finally {
          process.env.CAMPANHAS_COM_TETO = '1';
        }
        await nadaSaiu();
      });
    });

    describe('mandar', () => {
      it('da pergunta ao envio: a mensagem inteira, a frase digitada, o PIN errado que conta, o certo, e uma vez só', async () => {
        await aTercaDoRegem();
        const [resposta, mostrada, ...mais] = await mister.escreve(quem.presidente, 'manda a da terça', ver('terça'), PRONTA);
        expect([ditas([resposta]), mais, titulos(mostrada)]).toEqual([['Está pronta para você conferir.'], [], []]);
        expect(semNbsp(mostrada.texto)).toBe(
          [
            '*Campanha nº 1: A terça fraca*',
            'Para 200 pessoas, amanhã, terça, 13/04, às 17:30, na Loja Centro.\nCusta R$ 64,34. Ela se paga com 6 pedidos a mais.\nOutras 22 pessoas ficam sem receber, para medir se ela vendeu mesmo.',
            TEXTO, 'Para mandar, escreva *enviar 1*. Depois vem o seu PIN.',
          ].join('\n\n'),
        );
        // À IA vai só que ela está pronta: nem o texto, nem o que digitar.
        expect(oQueLeu()).not.toMatch(/Praça Duplo|enviar 1/);
        expect(await banco.propostas()).toEqual([]);

        // "Pode mandar" não manda.
        expect(ditas(await mister.escreve(quem.presidente, 'pode mandar', diz('Para mandar, digite a frase que está na mensagem.')))).toHaveLength(1);
        await nadaSaiu();

        const [link] = await mister.escreve(quem.presidente, 'Enviar 1');
        expect(semNbsp(link.texto)).toMatch(/^Mandar a campanha nº 1: A terça fraca\.\n• Para 200 pessoas, na Loja Centro\n• Sai amanhã, terça, 13\/04, às 17:30\n• Custa R\$ 64,34\. Ela se paga com 6 pedidos a mais\n• "Terça tem Praça Duplo por R\$ 29,90\. É só pedir no nosso cardápio\."\n\nAgora o seu PIN, nesta página\. Depois dele, ela sai amanhã, terça, 13\/04, às 17:30\. O pedido vale até \d\d:\d\d\.$/);
        expect(await banco.propostas()).toEqual([expect.objectContaining({ procedimento: 'mandar_campanha', situacao: 'proposta' })]);

        expect(ditas(await mister.digitaOPin(link, '111111'))).toEqual([]);
        expect(await q(`select pin_erros::int as erros, situacao from mister_proposta where tenant_id = $1`, [T])).toEqual([{ erros: 1, situacao: 'proposta' }]);
        await nadaSaiu();

        const feito = ditas(await mister.digitaOPin(link, PIN));
        expect(feito).toEqual([TEXTOS_DO_LINK.autorizada, expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Marcada: sai amanhã, terça, 13\/04, às 17:30, para 200 pessoas\. Até lá, dá para desistir em Delivery › Marketing › Propostas\.$/)]);
        const lidos = await envios();
        expect([await situacoes(), lidos.filter((e) => e.status === 'pendente').length, lidos.filter((e) => e.status === 'controle').length]).toEqual([['marcada'], 200, 22]);
        expect(await banco.mes()).toMatchObject({ marcado: 200 * 3217 });

        // De novo, pelo mesmo link e pela mesma frase: nada mais.
        await mister.digitaOPin(link, PIN).catch(() => undefined);
        expect(ditas(await mister.escreve(quem.presidente, 'enviar 1'))).toEqual(['Esta não espera mais: marcada, ainda não começou a sair.']);
        expect((await envios()).length).toBe(222);
        expect((await q(`select count(*)::int as n from campanha where tenant_id = $1`, [T]))[0].n).toBe(1);
        // Na trilha do Mister, só onde ver.
        const [{ detalhe }] = await q(`select detalhe from audit_log where tenant_id = $1 and acao = 'mister_proposta_executada' order by seq desc limit 1`, [T]);
        expect(JSON.stringify(detalhe)).not.toMatch(/R\$|29,90/);
      });

      it('sem o PIN criado, ele diz onde criar; duas de uma vez, uma de cada vez; e o número que ninguém pediu segue como pergunta', async () => {
        await mister.semente.gente(30);
        for (const texto of [TEXTO, 'Quarta tem milk-shake em dobro.']) await escrita(texto);
        for (const qual of ['nº 1', 'nº 2']) await mister.escreve(quem.presidente, `mostra a ${qual}`, ver(qual), PRONTA);
        expect(ditas(await mister.escreve(quem.presidente, 'enviar 1 e 2'))).toEqual([TEXTOS_DA_CAMPANHA.umaDeCadaVez]);
        expect(ditas(await mister.escreve(quem.presidente, 'enviar 9', diz('Não há uma campanha nº 9.')))).toEqual(['Não há uma campanha nº 9.']);
        await q(`delete from mister_aprovacao where tenant_id = $1`, [T]);
        expect(ditas(await mister.escreve(quem.presidente, 'enviar 1'))).toEqual([TEXTOS_DA_CAMPANHA.semPin(1, 'enviar 1')]);
        expect([await banco.propostas(), await situacoes(), await envios()]).toEqual([[], ['esperando', 'esperando'], []]);
      });

      it('o "enviar 1" que responde a outra parte do Regem não abre a página da campanha', async () => {
        await mister.semente.gente(30);
        await escrita();
        await mister.escreve(quem.presidente, 'mostra', ver(), PRONTA);
        // Depois da campanha, as compras pediram o mesmo número.
        await q(`insert into mister_enviada (tenant_id, colaborador_id, telefone, tipo, texto, wamid, enviada_em) values ($1, $2, $3, 'resposta', 'Pedido nº 1 pronto. Para mandar, digite *enviar 1*.', $4, now() + interval '1 second')`, [
          T, quem.presidente.colaboradorId, mister.telefoneDe(quem.presidente), `wamid.${randomUUID()}`,
        ]);
        expect(ditas(await mister.escreve(quem.presidente, 'enviar 1', diz('Vou ver o pedido.')))).toEqual(['Vou ver o pedido.']);
        expect(await banco.propostas()).toEqual([]);
        await nadaSaiu();
      });

      it('o gerente não manda: nem pela ferramenta, nem digitando a frase', async () => {
        await mister.semente.gente(30);
        await escrita();
        await mister.escreve(quem.gerente, 'manda a campanha', ver(), diz('Quem manda é o presidente.'));
        expect(oQueLeu()).toContain('Quem manda uma campanha é o presidente');
        expect(ditas(await mister.escreve(quem.gerente, 'enviar 1', diz('Isso é com o presidente.')))).toEqual(['Isso é com o presidente.']);
        await nadaSaiu();
      });

      it('entre o link e o PIN: quem mandou SAIR não recebe, e a campanha que mudou não sai', async () => {
        const [primeira, ...gente] = await mister.semente.gente(30);
        const id = await escrita();
        const link = await enviar();
        await mister.semente.sair(primeira);
        expect(ditas(await mister.digitaOPin(link, PIN))[1]).toMatch(/^✅ Feito às/);
        expect((await envios()).map((e) => e.telefone)).not.toContain(primeira.telefone);
        expect((await envios()).length).toBeLessThanOrEqual(gente.length);
        await mister.campanhas.mandar.desistir(quem.presidente, null, id, 2, agora);

        await escrita('Quarta tem milk-shake em dobro.');
        const outro = await enviar('nº 2');
        await q(`update campanha_proposta set mensagem = 'Quarta tem milk-shake pela metade do preço.', versao = versao + 1 where tenant_id = $1 and numero = 2`, [T]);
        const antes = (await envios()).length;
        expect(ditas(await mister.digitaOPin(outro, PIN))).toEqual([TEXTOS_DO_LINK.autorizada, expect.stringContaining(TEXTOS_DA_CAMPANHA.mudouNoMeio)]);
        expect([(await envios()).length, (await situacoes())[1]]).toEqual([antes, 'esperando']);
      });

      it('sem o PIN dado, a porta do envio recusa, mesmo com a proposta da conversa na mão', async () => {
        await mister.semente.gente(30);
        await escrita();
        await enviar();
        const [{ id }] = await banco.propostas();
        const { mandar } = mister.campanhas;
        await expect(mandar.mandarPelaProposta(quem.presidente, id, agora)).rejects.toMatchObject({ response: { code: 'FALTA_PIN' } });
        // Nem com a de outra pessoa, já autorizada.
        const outra = await banco.usuario(T, 'Olga Sócia', 'presidente', null);
        await q(`update mister_proposta set situacao = 'executando', autorizada_por = $2, respondida_em = now() where id = $1`, [id, quem.presidente.colaboradorId]);
        await expect(mandar.mandarPelaProposta(outra, id, agora)).rejects.toMatchObject({ response: { code: 'FALTA_PIN' } });
        await nadaSaiu();
      });
    });

    describe('escrever uma', () => {
      it('o sorteio, a lei não deixa: o motivo vem inteiro, e nada fica guardado', async () => {
        await mister.escreve(quem.presidente, 'manda o sorteio de uma batata', escrever('Peça hoje e concorra ao sorteio de uma batata grande.'), diz('Sorteio pede autorização do governo.'));
        const { erro } = mister.oQueAIaLeu();
        expect(erro).toMatch(/^Assim a lei não deixa mandar\. .*No lugar: .*A regra: .*Só proponha o outro texto se a pessoa quiser\.$/s);
        expect([await banco.propostas(), await situacoes()]).toEqual([[], []]);
      });

      it.each(['presidente', 'gerente'] as const)('o %s escreve, confere e toca: vira uma proposta, uma vez só, e nada sai', async (nome) => {
        const u: AuthUser = quem[nome];
        const [, pergunta] = await mister.escreve(u, 'escreve uma da quinta', escrever('Quinta tem costela no bafo na Loja Centro.'), diz('Confira logo abaixo.'));
        expect(pergunta.texto).toBe(
          [
            `Guardar esta campanha como proposta, para os clientes ${nome === 'gerente' ? 'da Loja Centro' : 'de todas as lojas'}`, '"Quinta tem costela no bafo na Loja Centro."',
            '• Nada sai agora: ela espera o presidente, com quem recebe e o custo', '', 'Guardo assim? A pergunta vale por 1 hora.',
          ].join('\n'),
        );
        expect([titulos(pergunta), await situacoes()]).toEqual([['Guardar a proposta', 'Mudar o texto'], []]);
        const [comecou, feito] = ditas(await mister.toca(u, pergunta, 'Guardar a proposta'));
        expect([comecou, feito]).toEqual(['Guardando agora…', expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Virou a campanha nº 1\. Nada saiu ainda\./)]);
        expect(feito).toContain(nome === 'gerente' ? 'Quem manda é o presidente' : 'Se quiser mandar, me peça para mostrar a campanha.');
        expect(ditas(await mister.toca(u, pergunta, 'Guardar a proposta'))).toEqual(['Essa pergunta já foi respondida.']);
        // A do gerente é um pedido ao presidente, como na tela.
        expect(await q(`select situacao, motivo, unidade_id::text as loja from campanha_proposta where tenant_id = $1`, [T])).toEqual([
          { situacao: 'esperando', motivo: nome === 'gerente' ? 'pedida' : 'escrita', loja: nome === 'gerente' ? banco.centro.id : null },
        ]);
        expect(await envios()).toEqual([]);
      });
    });

    // ─── o portão da fase ────────────────────────────────────────────────────

    it('uma campanha para no teto e não chega a quem pediu para sair', async () => {
      // O teto é o menor que a tela aceita, R$ 10,00: cabem 31 mensagens no mês, e 80 pessoas combinam. Cinco pediram para sair, uma delas depois de a
      // campanha ser marcada.
      const gente = await mister.semente.gente(80);
      const sairam = gente.slice(0, 5);
      for (const g of sairam.slice(0, 4)) await mister.semente.sair(g);
      await banco.comTeto(1000);
      const { saidas } = mister.campanhas.zap;
      /** Mostra, digita a frase, põe o PIN; a hora chega, e o envio roda até não ter mais o que mandar. Devolve para quantos a mensagem dizia ir. */
      const manda = async (qual: string): Promise<number> => {
        const [, mostrada] = await mister.escreve(quem.presidente, 'manda essa', ver(qual), PRONTA);
        const cabem = Number(/^Para (\d+) pessoas/m.exec(semNbsp(mostrada?.texto ?? ''))?.[1]);
        const [link] = await mister.escreve(quem.presidente, qual.replace('nº', 'enviar'));
        expect(ditas(await mister.digitaOPin(link, PIN))[1]).toMatch(/^✅ Feito às/);
        if (!(await q(`select 1 from marketing_optout where telefone = $1`, [`55${sairam[4].telefone}`])).length) await mister.semente.sair(sairam[4]);
        // O banco vive hoje, e a conversa em 2027: para ele, a hora chegou.
        await q(`update campanha set inicia_em = least(now(), $2) - interval '1 minute', termina_em = null where tenant_id = $1 and status = 'enviando'`, [T, AGORA]);
        await mister.campanhas.zap.volta(40);
        return cabem;
      };

      await escrita();
      expect(await manda('nº 1')).toBe(18); // uma campanha usa no máximo 60% do teto
      const daPrimeira = saidas.length;
      expect(daPrimeira).toBeGreaterThanOrEqual(17);
      expect(daPrimeira).toBeLessThanOrEqual(18);
      await escrita('Quarta tem milk-shake em dobro.');
      expect(await manda('nº 2')).toBeLessThanOrEqual(31 - daPrimeira);

      const mes = (await banco.mes())!;
      expect([saidas.length, mes.usado, mes.usado <= mes.teto, mes.marcado]).toEqual([31, 31 * 3217, true, 0]);
      for (const g of sairam) expect(saidas.map((x) => x.para)).not.toContain(`55${g.telefone}`);
      expect(new Set(saidas.map((x) => x.para)).size).toBe(saidas.length);

      // Com o teto gasto, a próxima nem se mostra: não há frase para digitar, e nada sai.
      await escrita('Quinta tem costela no bafo.');
      await mister.escreve(quem.presidente, 'manda a da costela', ver('nº 3'), diz('O teto do mês chegou.'));
      expect(oQueLeu()).toMatch(/O teto do mês chegou, e esta campanha não cabe/);
      expect([(await situacoes())[2], saidas.length]).toEqual(['esperando', 31]);
    });
  });
}
