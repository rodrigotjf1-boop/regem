import { randomUUID } from 'node:crypto';
import { AGORA, onde } from '../regras-do-salao/banco-do-salao.teste-spec';
import { NO_FIM_DA_PAGINA, oMesDoCaderno } from '../regras-do-salao/portao-pg.teste-spec';
import { TEXTOS_DO_SALAO_NO_MISTER as T_ } from './mister-acoes-salao';
import { titulos, type Dita, type Passo } from './mister-da-saude.teste-spec';
import { diz, ditas, type ACasa, type MisterDoSalao } from './mister-do-salao.teste-spec';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS DO SALÃO NO WHATSAPP (fase ST5; chamada pela `mister-salao-pg.spec.ts`): o que cada pessoa lê, o que só se grava com o toque, e a lista da noite, que só sai
// com "enviar" e o número. Em toda prova, a conta de ninguém muda e a Escala também não.

export function provaDoSalaoPelaConversa(m: MisterDoSalao): void {
  const banco = m.doSalao;
  const { q, T } = banco;
  const le = (assuntoDoSalao: string, o: object = {}): Passo => ({ usa: 'salao_da_loja', com: { assuntoDoSalao, ...o } });
  const lista = (paraQuem = 'Caio', qualRecado = 'lista'): Passo => ({ usa: 'recado_do_salao', com: { qualRecado, paraQuem } });
  const propoe = (acao: string, doSalao: object = {}): Passo => ({ usa: 'propor_acao', com: { acao, doSalao } });
  const mandados = (): Promise<any[]> => q(`select numero::int as numero, tipo, mandado_em is not null as foi from salao_recado where tenant_id = $1 order by numero`, [T]);
  const doCaio = async (): Promise<string[]> => (await banco.recados.paraMim(banco.quemE(c.caio, banco.centro))).recados.map((r) => r.texto);
  let c: ACasa;
  let antes: string;

  // O PORTÃO, pela conversa: o mês de contas conferido à mão (`portao-pg.teste-spec.ts`) dá, aqui, as mesmas cobranças e as mesmas somas.
  it('o mês do caderno, perguntado ao Mister: as mesmas contas e o mesmo valor, tipo por tipo', async () => {
    const quem = await banco.quemMexe();
    await oMesDoCaderno(banco, quem);
    await m.ligar(quem.presidente, 'Paula');
    await m.escreve(quem.presidente, 'O que cobraram errado este mês?', le('cobrancas'), diz('Achei cobranças em 5 tipos.'));
    const DIZ: Record<keyof typeof NO_FIM_DA_PAGINA, RegExp> = { balcao: /balcão/, couvert: /[Cc]ouvert/, multa: /[Mm]ulta/, minima: /[Mm]ínima/, precos: /[Dd]ois preços/ };
    const lidas: any[] = m.oQueAIaLeu().cobrancas;
    const contas = (x: any): number => (/^\d+/.test(x.quantas) ? Number(/^\d+/.exec(x.quantas)![0]) : 0);
    for (const [tipo, [quantas, centavos]] of Object.entries(NO_FIM_DA_PAGINA)) {
      const doTipo = lidas.filter((x) => DIZ[tipo as keyof typeof DIZ].test(x.cobranca));
      expect([tipo, doTipo.reduce((s, x) => s + contas(x), 0), Math.round(doTipo.reduce((s, x) => s + x.cobradoAMaisEmReais, 0) * 100)]).toEqual([tipo, quantas, centavos]);
    }
    expect(lidas).toHaveLength(7);
  });

  describe('as regras do salão, no WhatsApp', () => {
    beforeEach(async () => {
      c = await m.aCasa();
      antes = await banco.contasEEscala();
    });
    afterEach(async () => expect(await banco.contasEEscala()).toBe(antes));

    describe('o que cada pessoa lê', () => {
      it('o que falta para o show; a troca que resolve é só uma sugestão, com o caminho para a Escala', async () => {
        const [r] = await m.escreve(c.quem.gerente, 'O que falta para sábado?', le('show'), diz('Faltam três coisas.'));
        const [noite] = m.oQueAIaLeu().noites;
        expect(noite.faltam).toEqual([
          'Placa do couvert na entrada: sem o valor avisado antes, o cliente pode não pagar', 'Alguém com o curso, das 22:00 à 01:00: trocar Ana com Caio resolve', 'Quem conta as pessoas na porta: a licença diz 120 pessoas',
        ]);
        expect(r.texto).toMatch(/Checklist & registros › Salão\nhttps:[^ ]+\/docs\?aba=salao\n[^]*Escalas\nhttps:[^ ]+\/escala$/);
        // Na aba do curso, a mesma noite dá a mesma resposta.
        await m.escreve(c.quem.gerente, 'E o curso?', le('curso'), diz('A Ana tem.'));
        expect(JSON.stringify(m.oQueAIaLeu())).toMatch(/sábado, 23\/01, das 22:00 à 01:00: Ana \(das 17:00 às 22:00\) e Caio \(das 18:00 às 01:00\) trocam de horário um com o outro/);
      });

      it('o valor cobrado a mais é só de quem vê valores; a gerente da outra loja não vê as contas daqui', async () => {
        const [p, g, n] = [c.quem.presidente, c.quem.gerente, c.quem.gerenteDoNorte];
        await m.escreve(p, 'Estão cobrando errado?', le('cobrancas'), diz('Sim, no balcão.'));
        expect(m.oQueAIaLeu().cobrancas).toEqual([expect.objectContaining({ cobranca: 'Os 10% em venda de balcão', loja: 'Loja Centro', quantas: '3 contas', cobradoAMaisEmReais: 9 })]);
        await m.escreve(g, 'Estão cobrando errado?', le('cobrancas'), diz('Sim, no balcão.'));
        expect(m.oQueAIaLeu().cobrancas).toHaveLength(1);
        expect(JSON.stringify(m.oQueAIaLeu())).not.toMatch(/EmReais|R\$/);
        await m.escreve(n, 'Estão cobrando errado?', le('cobrancas'), diz('Aqui não.'));
        expect(m.oQueAIaLeu()).toMatchObject({ porLoja: [{ loja: 'Loja Norte', paraConferir: 'nada' }] });
        expect(JSON.stringify(m.oQueAIaLeu())).not.toContain('Centro');
      });

      it('"posso cobrar?": a regra com a data em que a DMS a conferiu; sem conferir há 180 dias, ninguém ouve que a lei proíbe', async () => {
        await m.escreve(c.quem.gerente, 'Posso cobrar consumação mínima?', le('pode_cobrar', { oQueCobrar: 'minima' }), diz('Não.'));
        expect(m.oQueAIaLeu().aRegra[0]).toMatchObject({ naoPode: expect.stringContaining('Lei'), conferidaEm: '30/12/2026' });
        await q(`update vencimento_regra set conferida_em = '2026-06-01' where tipo = 'cobranca_minima'`);
        await m.escreve(c.quem.gerente, 'Posso cobrar consumação mínima?', le('pode_cobrar', { oQueCobrar: 'minima' }), diz('A DMS está conferindo a regra.'));
        expect(m.oQueAIaLeu().aRegra[0]).toEqual({ loja: expect.stringContaining('Loja Centro'), regra: expect.stringContaining('conferindo') });
      });

      it('a comanda perdida: as contas abertas, pela hora, com os itens; o nome do cliente nem é lido', async () => {
        const conta = await banco.conta({ status: 'aberta', mesa: 'Mesa 7', em: AGORA.toISOString(), minutos: 40, linhas: [[c.lanche, 2, 30]] });
        await q(`update comanda set cliente = 'Fulano Sigiloso', identificador = 'Sigiloso da pulseira', fechada_em = null where id = $1`, [conta]);
        antes = await banco.contasEEscala();
        await m.escreve(c.quem.gerente, 'O cliente perdeu a comanda, chegou às 10h', le('comanda', { horaDaConta: '10:00' }), diz('Parece ser a da mesa 7.'));
        expect(m.oQueAIaLeu().contas).toEqual([{ loja: 'Loja Centro', mesa: 'Mesa 7', abriuAs: '10:00', itens: ['2x X-Bacon'] }]);
        expect(JSON.stringify(m.pedidos)).not.toContain('Sigiloso');
      });

      it('sem Checklist & registros no perfil, o gerente não lê, não propõe e não manda, nem com o número certo', async () => {
        const g = c.quem.gerente;
        const [, r] = await m.escreve(g, 'Manda a lista para o Caio', lista(), diz('Está logo abaixo.'));
        expect(r.texto).toContain('enviar 1');
        await banco.semOChecklist(g);
        await m.escreve(g, 'O que falta?', le('show'), diz('Isto é com o presidente.'));
        expect(m.oQueAIaLeu().erro).toBe(T_.semAcesso);
        await m.escreve(g, 'O vizinho reclamou', propoe('salao_som'), diz('Isto é com o presidente.'));
        expect(m.oQueAIaLeu().erro).toBe(T_.semAcesso);
        await m.escreve(g, 'enviar 1', diz('Não achei este número.'));
        expect([await mandados(), await banco.propostas()]).toEqual([[{ numero: 1, tipo: 'lista', foi: false }], []]);
      });
    });

    describe('a lista da noite', () => {
      it('a pessoa vê o texto inteiro; "pode mandar" não manda; "enviar 1" manda, só para quem ela disse, e uma vez só', async () => {
        const g = c.quem.gerente;
        const [ia, r] = await m.escreve(g, 'Manda a lista para o Caio', lista(), diz('Está logo abaixo, com o número.'));
        expect(ia.texto).toBe('Está logo abaixo, com o número.');
        expect(r.texto).toMatch(/^\*Recado do salão nº 1\*, para Caio\n\nShow na Loja Centro: sábado, 23\/01, das 20:00 às 23:00\.[^]*• Placa do couvert na entrada[^]*Para mandar, digite \*enviar 1\*\.$/);
        expect(JSON.stringify(m.oQueAIaLeu())).not.toContain('Placa do couvert');
        await m.escreve(g, 'pode mandar', diz('Digite a frase com o número.'));
        expect([await mandados(), await doCaio()]).toEqual([[{ numero: 1, tipo: 'lista', foi: false }], []]);

        expect(ditas(await m.escreve(g, 'Enviar 1'))).toEqual([T_.mandei('Caio')]);
        expect(m.fez).toBe('enviar_digitado');
        const [texto, ...mais] = await doCaio();
        expect([mais, r.texto.includes(texto)]).toEqual([[], true]);
        expect((await banco.recados.paraMim(banco.quemE(c.ana, banco.centro))).recados).toEqual([]);
        expect(ditas(await m.escreve(g, 'enviar 1'))).toEqual([T_.jaFoi('Caio')]);
        expect(await mandados()).toHaveLength(1);
        // Pedida de novo, é outro recado, com outro número.
        await m.escreve(g, 'Manda de novo para o Caio', lista(), diz('Está logo abaixo.'));
        expect(m.oQueAIaLeu().paraSair).toContain('enviar 2');
      });

      it('o que a lista dizia mudou: nada sai, e a pessoa vê como ficou antes de mandar', async () => {
        const g = c.quem.gerente;
        await m.escreve(g, 'Manda a lista para o Caio', lista(), diz('Está logo abaixo.'));
        await banco.foto(g, banco.centro, 'couvert');
        const [deNovo] = await m.escreve(g, 'enviar 1');
        expect(deNovo.texto.startsWith(T_.mudou)).toBe(true);
        expect([deNovo.texto.includes('Placa do couvert'), deNovo.texto.includes('enviar 1'), await doCaio()]).toEqual([false, true, []]);
        expect(ditas(await m.escreve(g, 'enviar 1'))).toEqual([T_.mandei('Caio')]);
        expect((await doCaio())[0]).not.toContain('Placa do couvert');
      });

      it('o número que o Mister ainda não mostrou aparece antes; o de outra área, o de outra loja e o que não existe seguem como uma conversa', async () => {
        const [g, n] = [c.quem.gerente, c.quem.gerenteDoNorte];
        const r: any = await banco.porta.prepararRecado(g, onde(g), { lojaId: banco.centro.id, id: randomUUID(), tipo: 'lista', noiteId: c.noite.id, paraId: c.caio });
        await m.escreve(n, `enviar ${r.numero}`, diz('Não achei.'));
        await m.escreve(g, 'enviar 999', diz('Não achei.'));
        const [mostra] = await m.escreve(g, `enviar ${r.numero}`);
        expect([mostra.texto.startsWith(T_.confira), mostra.texto.includes('*Recado do salão nº'), await doCaio()]).toEqual([true, true, []]);
        // Outra área pediu a mesma frase depois: a resposta é dela.
        await m.um(MisterNumeroService).enviar(m.telefoneDe(g), { texto: `*Pedido nº ${r.numero}*. Para mandar, digite *enviar ${r.numero}*.` }, { tenantId: T, unidadeId: g.unidadeId ?? null, colaboradorId: g.colaboradorId!, tipo: 'resposta' });
        await m.escreve(g, `enviar ${r.numero}`, diz('Isto é do pedido.'));
        expect(await doCaio()).toEqual([]);
      });

      it('dois números de uma vez, não; na conversa da tela, a mesma frase vale; e a sessão que espera o PIN espera', async () => {
        const g = c.quem.gerente;
        await m.escreve(g, 'Manda a lista para o Caio', lista(), diz('Está logo abaixo.'));
        await m.escreve(g, 'E as cobranças para a Duda', lista('Duda', 'cobrancas'), diz('Está logo abaixo.'));
        expect(ditas(await m.escreve(g, 'enviar 1 e 2'))).toEqual([T_.umDeCadaVez]);
        jest.spyOn(m.um(MisterPropostasService), 'sessaoPendente').mockResolvedValueOnce(true as any);
        expect(await m.escreve(g, 'enviar 1')).toEqual([]);
        expect((await mandados()).filter((x) => x.foi)).toEqual([]);
        expect(await m.naTela(g, 'enviar 2')).toEqual([T_.mandei('Duda')]);
        expect(await mandados()).toEqual([{ numero: 1, tipo: 'lista', foi: false }, { numero: 2, tipo: 'cobrancas', foi: true }]);
        const [asCobrancas] = (await banco.recados.paraMim(banco.quemE(c.duda, banco.centro))).recados;
        expect(asCobrancas.texto).not.toMatch(/R\$/);
      });

      it('o nome que ninguém tem volta com quem existe, e nenhum recado nasce', async () => {
        await m.escreve(c.quem.gerente, 'Manda para o Zeca', lista('Zeca'), diz('Não achei o Zeca.'));
        expect([m.oQueAIaLeu().erro.includes('Caio'), await mandados()]).toEqual([true, []]);
      });
    });

    describe('o que se grava com um toque', () => {
      const ultima = (l: Dita[]): Dita => l[l.length - 1];
      const naPorta = async () => (await q(`select c.nome from salao_noite n left join colaborador c on c.id = n.na_porta_id where n.id = $1`, [c.noite.id]))[0].nome;

      it('quem conta na porta: nada antes do toque, nada com "Agora não"; com o toque, a noite diz o que ainda falta', async () => {
        const g = c.quem.gerente;
        const pede = async () => ultima(await m.escreve(g, 'A Duda conta na porta', propoe('salao_na_porta', { quem: 'Duda' }), diz('Confira logo abaixo.')));
        const p = await pede();
        expect([titulos(p), p.texto.includes('Duda não está na escala desta noite'), await naPorta()]).toEqual([['Anotar', 'Agora não'], true, null]);
        expect(ditas(await m.toca(g, p, 'Agora não'))).toEqual([expect.stringContaining('não anotei ninguém')]);
        expect(await naPorta()).toBeNull();
        const [, feito] = ditas(await m.toca(g, await pede(), 'Anotar'));
        expect(feito).toMatch(/^✅ Feito às \d\d:\d\d\. Anotado: Duda conta na porta, de hora em hora\. Para o show de sábado, 23\/01, ainda falta: placa do couvert na entrada e alguém com o curso/);
        expect(await naPorta()).toBe('Duda');
        // O registro da empresa diz só onde ver: o nome está na trilha do salão.
        const trilha = await q(`select detalhe::text as d from audit_log where tenant_id = $1 and seq > $2 and acao like 'mister%'`, [T, banco.trilhaAte]);
        expect(trilha.length).toBeGreaterThan(0);
        expect(trilha.map((l) => l.d).join()).not.toContain('Duda');
      });

      it('alguém mudou a noite depois da pergunta: o toque não grava, e diz por quê', async () => {
        const g = c.quem.gerente;
        const p = ultima(await m.escreve(g, 'A Duda conta na porta', propoe('salao_na_porta', { quem: 'Duda' }), diz('Confira logo abaixo.')));
        await banco.porta.naPorta(g, onde(g), c.noite.id, { lojaId: banco.centro.id, pessoaId: c.caio, versao: c.noite.versao });
        expect(ditas(await m.toca(g, p, 'Anotar')).pop()).toMatch(/^(⚠️ |❌ )?Não deu: /);
        expect(await naPorta()).toBe('Caio');
      });

      it('o vizinho reclamou, e o som baixou: a hora e a vez, nada sobre quem reclamou', async () => {
        const g = c.quem.gerente;
        const reclamou = ultima(await m.escreve(g, 'O vizinho está reclamando do som', propoe('salao_som'), diz('Baixe agora e feche as portas.')));
        expect(reclamou.texto).toMatch(/^O vizinho reclamou do som às 10:40 \(Loja Centro\)\.[^]*A pergunta vale por 10 minutos\.$/);
        expect(ditas(await m.toca(g, reclamou, 'Anotar')).pop()).toContain('Quando baixar, me diga "baixei".');
        jest.setSystemTime(new Date(AGORA.getTime() + 4 * 60_000));
        const baixou = ultima(await m.escreve(g, 'baixei', propoe('salao_som_baixou'), diz('Certo.')));
        expect(titulos(baixou)).toEqual(['Baixei', 'Ainda não']);
        expect(ditas(await m.toca(g, baixou, 'Baixei')).pop()).toMatch(/Anotado: o som baixou às 10:44\.$/);
        expect(await q(`select count(*)::int as n, count(baixou_em)::int as baixaram from salao_som where tenant_id = $1`, [T])).toEqual([{ n: 1, baixaram: 1 }]);
        await m.escreve(g, 'baixei', propoe('salao_som_baixou'), diz('Não há reclamação esperando.'));
        expect(m.oQueAIaLeu().erro).toContain('Não há reclamação de som desta noite');
      });

      it('a pergunta a um colega sai inteira na mensagem, e só chega a ele depois do toque', async () => {
        const g = c.quem.gerente;
        const p = ultima(await m.escreve(g, 'Pergunta para o Caio da taxa no balcão', propoe('salao_perguntar', { quem: 'Caio', qualCobranca: 'taxa no balcão' }), diz('Confira logo abaixo.')));
        const pergunta = 'Caio, os 10% em venda de balcão: 3 contas. Você sabe o que aconteceu?';
        expect([p.texto.includes(`"${pergunta}"`), await doCaio()]).toEqual([true, []]);
        await m.toca(g, p, 'Perguntar');
        expect(await doCaio()).toEqual([pergunta]);
      });

      it('desligada no servidor: a conversa diz que não está disponível, e o toque que ficou para depois não grava', async () => {
        const g = c.quem.gerente;
        const p = ultima(await m.escreve(g, 'O vizinho reclamou', propoe('salao_som'), diz('Baixe agora.')));
        process.env.REGRAS_DO_SALAO = '';
        try {
          expect(ditas(await m.toca(g, p, 'Anotar')).pop()).toContain('Não deu: isto não está disponível agora. Nada foi gravado.');
          await m.escreve(g, 'O que falta para sábado?', le('show'), diz('Não está disponível.'));
          expect(m.oQueAIaLeu().erro).toBe(T_.salaoIndisponivel);
          await m.escreve(g, 'enviar 1', diz('Não achei.'));
        } finally {
          process.env.REGRAS_DO_SALAO = '1';
        }
        expect(await q(`select 1 from salao_som where tenant_id = $1`, [T])).toEqual([]);
      });
    });
  });
}
