import { randomUUID } from 'node:crypto';
import { AGORA, HOJE, naLoja, recusaDe, type BancoDasCampanhas, type QuemMexe } from './banco-das-campanhas.teste-spec';
import type { OrdemDeMandar } from './mandar.service';
import { foraDoCardapio, ofertasQueMudaram } from './oferta-de-agora';
import { prato } from './prato-do-desenho.teste-spec';
import { pecas, Semente, type Pecas } from './semente-das-campanhas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PREÇO DA MENSAGEM É O QUE A LOJA COBRA, no banco de verdade: na tela, no "enviar N" e na hora de sair, com o preço que sobe, o que baixa, o prato
// pausado, o prato igual e o que muda depois de a campanha estar marcada.

const PIN = '482615';
const UMA = 3217;
const agora = AGORA.getTime();
const TEXTO = 'Quinta tem Praça Duplo por R$ 29,90. É só pedir no nosso cardápio.';
const SAI = Date.parse(naLoja(HOJE, '17:30'));

export function provaDaOferta(banco: BancoDasCampanhas): void {
  describe('o preço da mensagem', () => {
    const { T } = banco;
    let quem: QuemMexe;
    let s: Semente;
    let p: Pecas;
    let duplo: string;

    const daTela = (sit?: string) => p.propostas.tela(quem.presidente, null, agora).then((t) => t.campanhas.filter((c) => !sit || c.sit === sit));
    const ver = (id: string, quando = agora): Promise<any> => p.propostas.uma(quem.presidente, null, id, quando);
    const escrita = async (texto = TEXTO, lojaId: string | null = null): Promise<string> => (await p.decidir.pedirNova(quem.presidente, null, { pedido: randomUUID(), texto, lojaId }, agora)).id;
    const mandar = async (id: string, o: Partial<OrdemDeMandar> = {}, quando = agora) => {
      const v = await ver(id, quando);
      return p.mandar.mandar(quem.presidente, null, id, { pedido: randomUUID(), versao: v.versao, quantos: v.quem.recebem, frase: `enviar ${v.numero}`, pin: PIN, ...o }, quando);
    };
    const usar = async (id: string, para: number, quando = agora) => p.decidir.preco(quem.presidente, null, id, { versao: (await ver(id, quando)).versao, para }, quando);
    /** O cadastro muda, e o quadro do lucro lê o cadastro. */
    const custa = async (reais: number, cheio = 34.8) => {
      await banco.q(`update produto set preco_venda = $2, preco_promocional = case when $3::numeric < $2::numeric then $3::numeric end where id = $1`, [duplo, cheio, reais]);
      p.lucro.ler.mockResolvedValue({ pratos: [prato({ produtoId: duplo, nome: 'Praça Duplo', cheio: Math.round(cheio * 100), preco: Math.round(reais * 100) })] });
    };
    const pausar = (loja: string, pausado = true) => banco.novo('produto_pausa_estoque', { id: randomUUID(), tenant_id: T, produto_id: duplo, unidade_id: loja, pausado });
    const gravada = async (id: string) => (await banco.q(`select situacao, mensagem, versao, parou, conta, produto_id, campanha_id, envio_pedido, sai_em from campanha_proposta where id = $1`, [id]))[0];
    const campanhas = async () => Number((await banco.q(`select count(*)::int as n from campanha where tenant_id = $1`, [T]))[0].n);
    const errosDePin = async () => Number((await banco.q(`select coalesce(sum(erros), 0)::int as n from campanha_pin where tenant_id = $1`, [T]))[0].n);
    /** O banco vive hoje, e o desenho em 2027: para ele, a hora chegou. */
    const aHoraChegou = () => banco.q(`update campanha set inicia_em = least(now(), $2) - interval '1 minute', termina_em = null where tenant_id = $1`, [T, AGORA]);
    /** Recusada com o PIN errado de propósito: se a conferência dele viesse antes, a tentativa contaria. */
    const naoManda = async (id: string, code: string) => {
      const e = await recusaDe(mandar(id, { pin: '111111' }), code);
      expect([await errosDePin(), await campanhas(), (await banco.mes())?.marcado]).toEqual([0, 0, 0]);
      return e;
    };

    beforeEach(async () => {
      s = new Semente(banco);
      p = pecas(banco);
      quem = await banco.quemMexe();
      await banco.comPin(quem.presidente, PIN);
      await banco.comTeto(30000);
      await s.modelo();
      duplo = await s.produto('Praça Duplo');
      await custa(29.9);
      await s.gente(20);
    });

    describe('a que espera', () => {
      it('o prato como estava: a tela não diz nada, e ela sai com o preço que a loja cobra', async () => {
        const id = await escrita();
        expect([(await daTela())[0], await ver(id)].map((x) => [x.mudou, x.parou])).toEqual([[null, null], [null, null]]);
        await mandar(id);
        await aHoraChegou();
        await p.zap.volta(20);
        expect(p.zap.saidas).toHaveLength(18);
        expect(p.zap.saidas[0].params![1]).toBe(TEXTO);
        expect((await ver(id)).sit).toBe('mandada');
      });

      it.each([['subiu', 31.9, 3190], ['baixou', 27.5, 2750]])('o preço %s: a tela diz de quanto para quanto, o "enviar" não sai, e um toque troca o texto', async (_qual, reais, para) => {
        const id = await escrita();
        await custa(reais);
        const mudou = { tipo: 'preco', produto: 'Praça Duplo', de: 2990, para };
        expect([(await daTela())[0].mudou, (await ver(id)).mudou]).toEqual([mudou, mudou]);
        const e = await naoManda(id, 'PRECO_MUDOU');
        expect(e.details).toEqual({ produto: 'Praça Duplo', de: 2990, para });
        expect(e.message.replace(/\s/g, ' ')).toBe(`Praça Duplo passou de R$ 29,90 para R$ ${reais.toFixed(2).replace('.', ',')} depois que esta mensagem foi escrita. Use o preço novo no texto, e mande.`);

        // O toque põe o preço que a tela mostrou, e nunca outro.
        await recusaDe(usar(id, para + 1), 'PRECO_MUDOU');
        await recusaDe(p.decidir.preco(quem.gerente, banco.centro.id, id, { versao: 1, para }, agora), 'SO_PRESIDENTE');
        expect(await usar(id, para)).toEqual({ id, versao: 2, saiEm: SAI, soMaiores: false });
        const v = await ver(id);
        expect([v.mensagem, v.mudou, v.conta.pedido.preco]).toEqual([TEXTO.replace('29,90', reais.toFixed(2).replace('.', ',')), null, para]);
        await recusaDe(p.decidir.preco(quem.presidente, null, id, { versao: 1, para }, agora), 'PROPOSTA_MUDOU');
        expect(await mandar(id)).toMatchObject({ marcada: true, quantos: 18 });
      });

      it('o preço voltou ao que a mensagem diz antes do toque: não há o que trocar', async () => {
        const id = await escrita();
        await custa(31.9);
        const { versao } = await ver(id);
        await custa(29.9);
        await recusaDe(p.decidir.preco(quem.presidente, null, id, { versao, para: 3190 }, agora), 'PROPOSTA_MUDOU');
        expect(await mandar(id)).toMatchObject({ marcada: true });
      });

      it('o prato pausado, tirado do cardápio, inativado ou apagado: a tela diz, e o "enviar" não sai', async () => {
        const id = await escrita(TEXTO, banco.centro.id);
        const fora = { tipo: 'fora', produto: 'Praça Duplo' };
        // Pausado só na outra loja, ela continua valendo.
        await pausar(banco.norte.id);
        expect((await ver(id)).mudou).toBeNull();
        await pausar(banco.centro.id);
        expect([(await daTela())[0].mudou, (await ver(id)).mudou]).toEqual([fora, fora]);
        expect((await naoManda(id, 'PRATO_FORA')).message).toBe('Praça Duplo não está à venda no cardápio digital agora. Volte a vender, ou escreva outro texto.');
        await recusaDe(usar(id, 2990), 'PRATO_FORA');
        await banco.q(`update produto_pausa_estoque set pausado = false where tenant_id = $1`, [T]);
        expect((await ver(id)).mudou).toBeNull();
        for (const parar of ['disponivel_cardapio = false', 'ativo = false', 'deleted_at = now()']) {
          await banco.q(`update produto set ${parar} where id = $1`, [duplo]);
          expect((await ver(id)).mudou).toMatchObject({ tipo: 'fora' });
          await naoManda(id, 'PRATO_FORA');
          await banco.q(`update produto set disponivel_cardapio = true, ativo = true, deleted_at = null where id = $1`, [duplo]);
        }
        expect(await mandar(id)).toMatchObject({ marcada: true });
      });

      it('a que fala para todas as lojas só para quando o prato está pausado em todas', async () => {
        const id = await escrita();
        await pausar(banco.centro.id);
        expect((await ver(id)).mudou).toBeNull();
        await banco.q(`update produto set pausado_estoque = true where id = $1`, [duplo]);
        expect((await ver(id)).mudou).toMatchObject({ tipo: 'fora' });
      });

      it('o texto de uma pessoa: sem preço, só importa o prato estar à venda; o que ainda diz o preço de antes não sai', async () => {
        const id = await escrita('Quinta tem Praça Duplo no nosso cardápio.');
        await custa(31.9);
        expect((await ver(id)).mudou).toBeNull();
        await pausar(banco.centro.id);
        await banco.q(`update produto set pausado_estoque = true where id = $1`, [duplo]);
        expect((await ver(id)).mudou).toMatchObject({ tipo: 'fora' });
        await banco.q(`update produto set pausado_estoque = false where id = $1`, [duplo]);

        const outra = await escrita('Sexta tem Praça Duplo a 31,90, só no cardápio.');
        await custa(33.9);
        const escrever = async (texto: string) => p.decidir.texto(quem.presidente, null, outra, { versao: (await ver(outra)).versao, texto }, agora);
        await escrever('Sexta é dia: Praça Duplo por 31,90, peça no cardápio.');
        expect((await ver(outra)).mudou).toEqual({ tipo: 'preco', produto: 'Praça Duplo', de: 3190, para: 3390 });
        // Com o preço certo escrito à mão, a conta é a de hoje, e a próxima mudança também aparece.
        await escrever('Sexta é dia: Praça Duplo por R$ 33,90, peça no cardápio.');
        expect((await ver(outra))).toMatchObject({ mudou: null, conta: { pedido: { preco: 3390 } } });
        await custa(32);
        expect((await ver(outra)).mudou).toMatchObject({ de: 3390, para: 3200 });
        await usar(outra, 3200);
        expect((await gravada(outra)).mensagem).toBe('Sexta é dia: Praça Duplo por R$ 32,00, peça no cardápio.');
      });

      it('trocou de prato no texto: vale o prato novo; o de antes, pausado, não segura a mensagem', async () => {
        const id = await escrita();
        const pudim = await s.produto('Pudim da casa', { preco_venda: 12 });
        await banco.q(`update produto set ativo = false where id = $1`, [duplo]);
        p.lucro.ler.mockResolvedValue({ pratos: [prato({ produtoId: pudim, nome: 'Pudim da casa', cheio: 1200 })] });
        await p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: 'Quinta tem Pudim da casa por R$ 12, só no cardápio.' }, agora);
        expect([(await ver(id)).mudou, (await gravada(id)).produto_id, (await gravada(id)).conta.preco]).toEqual([null, pudim, 1200]);
        await banco.q(`update produto set preco_venda = 14 where id = $1`, [pudim]);
        expect((await ver(id)).mudou).toEqual({ tipo: 'preco', produto: 'Pudim da casa', de: 1200, para: 1400 });
      });

      it('o prato com tamanhos: vale o preço do tamanho que a mensagem diz', async () => {
        const [media, grande] = [
          await banco.novo('produto_variacao', { tenant_id: T, produto_id: duplo, nome: 'Média', preco_venda: 29.9 }), await banco.novo('produto_variacao', { tenant_id: T, produto_id: duplo, nome: 'Grande', preco_venda: 39.9 }),
        ];
        const linha = (variacaoId: string, nome: string, preco: number, vendeu: number) => {
          const x = prato({ produtoId: duplo, nome: `Praça Duplo, ${nome}`, cheio: preco, vendeu, linha: { variacaoId } });
          return { ...x, id: variacaoId };
        };
        p.lucro.ler.mockResolvedValue({ pratos: [linha(media, 'Média', 2990, 400), linha(grande, 'Grande', 3990, 100)] });
        const id = await escrita('Quinta tem Praça Duplo, Grande por R$ 39,90. É só pedir no cardápio.');
        expect((await banco.q(`select variacao_id from campanha_proposta where id = $1`, [id]))[0].variacao_id).toBe(grande);
        // A promoção do produto não vale no tamanho, e o preço do outro tamanho não importa.
        await banco.q(`update produto_variacao set preco_venda = 25 where id = $1`, [media]);
        expect((await ver(id)).mudou).toBeNull();
        await banco.q(`update produto_variacao set preco_cardapio = 41 where id = $1`, [grande]);
        expect((await ver(id)).mudou).toMatchObject({ tipo: 'preco', de: 3990, para: 4100 });
        await banco.q(`update produto_variacao set ativo = false where id = $1`, [grande]);
        expect((await ver(id)).mudou).toMatchObject({ tipo: 'fora' });
      });

      it('o preço é o do cardápio digital: o próprio dele, a promoção que vale e a que já não vale', async () => {
        const id = await escrita();
        const agoraE = async (campos: string) => {
          await banco.q(`update produto set preco_venda = 34.8, preco_cardapio = null, preco_promocional = null where id = $1`, [duplo]);
          await banco.q(`update produto set ${campos} where id = $1`, [duplo]);
          const m = (await ofertasQueMudaram(banco.db, T, [id])).get(id);
          return m?.tipo === 'preco' ? m.para : 'igual';
        };
        expect([
          await agoraE('preco_venda = 29.9'), await agoraE('preco_cardapio = 29.9'), await agoraE('preco_cardapio = 36, preco_promocional = 29.9'), await agoraE('preco_cardapio = 28, preco_promocional = 29.9'),
          await agoraE('preco_promocional = 40'),
        ]).toEqual(['igual', 'igual', 'igual', 2800, 3480]);
      });

      it('o que a loja não vende agora não entra na proposta da semana', async () => {
        const outro = await s.produto('Batata grande');
        await pausar(banco.centro.id);
        expect([...(await foraDoCardapio(banco.db, T, banco.centro.id))]).toEqual([duplo]);
        expect([...(await foraDoCardapio(banco.db, T, banco.norte.id))]).toEqual([]);
        await banco.q(`update produto set disponivel_cardapio = false where id = $1`, [outro]);
        expect([...(await foraDoCardapio(banco.db, T, null))]).toEqual([outro]);
      });
    });

    describe('a que já estava marcada', () => {
      const marcada = async (texto = TEXTO) => {
        const id = await escrita(texto);
        await mandar(id);
        return id;
      };

      it('o preço mudou antes da hora: a tela avisa, ninguém recebe, o lugar no teto volta e a lista diz por quê', async () => {
        const id = await marcada();
        expect(await banco.mes()).toMatchObject({ marcado: 18 * UMA });
        await custa(31.9);
        expect((await daTela('marcada'))[0].mudou).toEqual({ tipo: 'preco', produto: 'Praça Duplo', de: 2990, para: 3190 });
        await aHoraChegou();
        await p.zap.volta(5);
        expect([p.zap.saidas, await campanhas(), await banco.mes()]).toEqual([[], 0, expect.objectContaining({ usado: 0, marcado: 0 })]);
        const parou = { tipo: 'preco', produto: 'Praça Duplo', de: 2990, para: 3190, faltavam: 18 };
        expect(await gravada(id)).toMatchObject({ situacao: 'nao_saiu', parou, versao: 3, campanha_id: null, envio_pedido: null, mensagem: TEXTO });
        const [naTela] = await daTela();
        expect(naTela).toMatchObject({ id, sit: 'nao_saiu', parou, mudou: { tipo: 'preco', para: 3190 }, quantos: 18, custo: null });
        expect(await ver(id)).toMatchObject({ sit: 'nao_saiu', parou, quem: null, medida: null, podeDesistir: false, passou: false });
        // O gerente lê o porquê; o custo continua não sendo dele.
        const doGerente: any = await p.propostas.uma(quem.gerente, banco.centro.id, id, agora);
        expect([doGerente.parou, 'custo' in doGerente, 'conta' in doGerente]).toEqual([parou, false, false]);

        // Um toque: o texto com o preço novo volta a esperar, no mesmo dia, e pode ser mandado de novo.
        const depois = Date.parse(naLoja(HOJE, '17:34'));
        expect(await usar(id, 3190, depois)).toEqual({ id, versao: 4, saiEm: Date.parse(naLoja(HOJE, '18:10')), soMaiores: false });
        expect(await gravada(id)).toMatchObject({ situacao: 'esperando', parou: null, mensagem: TEXTO.replace('29,90', '31,90') });
        expect(await mandar(id, {}, depois)).toMatchObject({ marcada: true, quantos: 18 });
        await aHoraChegou();
        await p.zap.volta(20);
        expect([p.zap.saidas.length, p.zap.saidas[0].params![1]]).toEqual([18, TEXTO.replace('29,90', '31,90')]);
      });

      it('o prato foi pausado depois de marcada: também não sai, e de volta à venda o mesmo texto espera de novo', async () => {
        const id = await marcada();
        await banco.q(`update produto set disponivel_cardapio = false where id = $1`, [duplo]);
        await aHoraChegou();
        await p.zap.volta(3);
        expect([p.zap.saidas, (await gravada(id)).parou, await banco.mes()]).toEqual([[], { tipo: 'fora', produto: 'Praça Duplo', faltavam: 18 }, expect.objectContaining({ marcado: 0 })]);
        await banco.q(`update produto set disponivel_cardapio = true where id = $1`, [duplo]);
        const v = await ver(id);
        expect([v.sit, v.mudou]).toEqual(['nao_saiu', null]);
        await p.decidir.texto(quem.presidente, null, id, { versao: v.versao, texto: v.mensagem }, agora);
        expect((await ver(id)).sit).toBe('pedir');
      });

      it('mudou no meio do envio: quem faltava não recebe, o que saiu conta, e a lista diz que parou', async () => {
        const id = await marcada();
        await aHoraChegou();
        await p.zap.volta(5);
        await custa(31.9);
        await p.zap.volta(5);
        expect(p.zap.saidas).toHaveLength(5);
        expect(await banco.mes()).toMatchObject({ usado: 5 * UMA, marcado: 0 });
        const parou = { tipo: 'preco', produto: 'Praça Duplo', de: 2990, para: 3190, faltavam: 13 };
        expect(await ver(id)).toMatchObject({ sit: 'mandada', quantos: 5, parou, mudou: null });
        const { campanha_id } = await gravada(id);
        const envios = await banco.situacoes(campanha_id);
        expect(envios.filter((e) => e.status === 'excluido').map((e) => e.erro)).toEqual(Array(13).fill('o preço da mensagem mudou'));
        expect((await banco.q(`select status from campanha where id = $1`, [campanha_id]))[0].status).toBe('concluida');
      });

      // O pedido chegou antes da hora, e a volta do envio, logo depois dela.
      it('o presidente desiste no mesmo instante em que ela ia parar: uma das duas vale, e o lugar no teto volta uma vez só', async () => {
        const id = await marcada();
        await custa(31.9);
        await aHoraChegou();
        const fins = await banco.cruzando(`select 1 as ok from campanha_proposta where id = $1 for update`, [id], [
          () => p.zap.volta(), () => p.mandar.desistir(quem.presidente, null, id, 2, Math.min(jest.getRealSystemTime(), +AGORA) - 2 * 60_000) as Promise<any>,
        ]);
        expect(fins[0].status).toBe('fulfilled');
        expect(['nao_saiu', 'desistida']).toContain((await gravada(id)).situacao);
        expect([p.zap.saidas, await campanhas(), await banco.mes()]).toEqual([[], 0, expect.objectContaining({ usado: 0, marcado: 0 })]);
      });

      it('a de outra origem, escrita na aba Campanhas, não é conferida: ela não guarda prato nem preço', async () => {
        const [g] = await s.gente(1);
        await banco.campanha([g.telefone], { mensagem: 'Praça Duplo por R$ 29,90', template_nome: 'oferta_da_loja' });
        await custa(31.9);
        await p.zap.volta();
        expect(p.zap.saidas).toHaveLength(1);
      });

      it('"Agora não" tira da lista a que não saiu, e a mesma ideia descansa', async () => {
        const id = await marcada();
        await custa(31.9);
        await aHoraChegou();
        await p.zap.volta();
        expect(await p.decidir.agoraNao(quem.presidente, null, id, { versao: 3, motivo: 'nao_gostei' }, agora)).toEqual({ guardado: true, volta: '2027-05-12' });
        expect(await daTela()).toEqual([]);
      });
    });

    describe('a hora nova de quem perdeu a dela', () => {
      /** Uma que não saiu às 17:30, com este motivo. */
      const naoSaiu = async (porque: Record<string, unknown>, motivo = 'dia_fraco') => {
        const id = await escrita();
        await banco.q(`update campanha_proposta set motivo = $2, porque = $3::jsonb, situacao = 'nao_saiu', parou = '{"tipo":"fora","produto":"Praça Duplo","faltavam":18}' where id = $1`, [id, motivo, JSON.stringify(porque)]);
        return id;
      };
      const deNovo = async (id: string, dia: string, hora: string) => {
        const quando = Date.parse(naLoja(dia, hora));
        return (await p.decidir.texto(quem.presidente, null, id, { versao: 1, texto: TEXTO }, quando)).saiEm;
      };
      it('no mesmo dia, daqui a meia hora; tarde demais, a do dia da semana espera a semana que vem', async () => {
        expect(await deNovo(await naoSaiu({ fraco: { diaDaSemana: 1 } }), HOJE, '18:05')).toBe(Date.parse(naLoja(HOJE, '18:40')));
        expect(await deNovo(await naoSaiu({ fraco: { diaDaSemana: 1 } }), HOJE, '20:45')).toBe(Date.parse(naLoja('2027-04-19', '17:30')));
        expect(await deNovo(await naoSaiu({ fraco: { diaDaSemana: 1 } }), '2027-04-21', '10:00')).toBe(Date.parse(naLoja('2027-04-26', '17:30')));
      });
      it('a da data e a do que vai vencer valem até a véspera; a escrita à mão, no próximo fim de tarde', async () => {
        expect(await deNovo(await naoSaiu({ data: { dia: '2027-04-15' } }, 'data'), '2027-04-13', '09:00')).toBe(Date.parse(naLoja('2027-04-13', '17:30')));
        await recusaDe(deNovo(await naoSaiu({ data: { dia: '2027-04-13' } }, 'data'), HOJE, '21:30'), 'HORA_PASSOU');
        await recusaDe(deNovo(await naoSaiu({ sobra: { vence: '2027-04-14' } }, 'sobra'), '2027-04-14', '09:00'), 'HORA_PASSOU');
        expect(await deNovo(await naoSaiu({}, 'escrita'), '2027-04-14', '19:00')).toBe(Date.parse(naLoja('2027-04-15', '17:30')));
      });
      it('a mesma ideia já foi proposta de novo: a que volta não toma o lugar dela', async () => {
        const id = await naoSaiu({ fraco: { diaDaSemana: 1 } });
        const nova = await escrita('Quinta tem costela no bafo.');
        await banco.q(`update campanha_proposta set chave = 'dia_fraco:x:1' where id = any($1::uuid[])`, [[id, nova]]);
        await deNovo(id, HOJE, '18:05');
        expect((await banco.q(`select chave from campanha_proposta where id = any($1::uuid[]) order by chave nulls last`, [[id, nova]])).map((l) => l.chave)).toEqual(['dia_fraco:x:1', null]);
      });
    });
  });
}
