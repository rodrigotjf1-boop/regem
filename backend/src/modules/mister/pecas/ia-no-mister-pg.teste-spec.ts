import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { instanteDeSaoPaulo } from '../../../common/pedido-agendado';
import { AssistentesDeIaService } from '../../assistentes-de-ia/assistentes-de-ia.service';
import { GoogleDaVitrineService } from '../../assistentes-de-ia/google/google-da-vitrine.service';
import { RegemDaVitrineService } from '../../assistentes-de-ia/regem-da-vitrine.service';
import { BancoDaFoto, type QuemMexe } from '../../camera-e-foto/banco-da-foto.teste-spec';
import { CardapioService } from '../../cardapio/cardapio.service';
import { DiasEspeciaisService } from '../../cardapio/dias-especiais.service';
import { IaParaAvisarService } from '../../ia-do-dono/ia-para-avisar.service';
import { IaPeloMisterService } from '../../ia-do-dono/ia-pelo-mister.service';
import { LigacoesDaIaService } from '../../ia-do-dono/ligacoes.service';
import { IaDoDonoPinService } from '../../ia-do-dono/pin.service';
import { TelaDaIaService } from '../../ia-do-dono/tela.service';
import { ligarAsChaves, comPin, PIN } from '../autorizacoes/semente.teste-spec';
import { MisterPropostasService } from '../mister-propostas.service';
import { type Dita, titulos } from '../mister-da-saude.teste-spec';
import { mexerNasChaves } from './chaves.teste-spec';
import { ACOES_DA_IA, AVISOS_DA_IA } from './ia';
import { type BancoDasPecas, diz, MisterDasPecas, propoe, semNbsp, textos, usa } from './mister-das-pecas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A IA DO DONO NO MISTER (VI4; chamada pela `mister-pecas-pg.spec.ts`). É segunda, 08/11/2027, 10:00. O Claude da Paula, a presidente, parou sozinho às 03:12.
// O da Marina, gerente da Loja Centro, vence na sexta. O ChatGPT da Paula leu a loja ontem. Faltam dados no cardápio digital.

const HOJE = '2027-11-08';
const ONTEM = '2027-11-07';
const as = (dia: string, hora: string): Date => instanteDeSaoPaulo(`${dia}T${hora}`)!;
const ONDE = 'Configurações › Aplicativos conectados';
/** O que uma prova deixa, dos filhos para os pais. As pessoas e as lojas ficam. */
const ENTRE_UMA_E_OUTRA = [
  'ia_dono_consulta', 'ia_dono_ligacao', 'ia_dono_ajuste', 'assistente_google_correcao', 'assistente_google', 'avaliacao_google', 'assistente_pedido', 'assistente_chegada', 'assistente_vitrine',
  'cardapio_config', 'produto', 'mister_aprovacao',
];

class AIaNoMister extends BancoDaFoto {
  constructor(private readonly raiz: BancoDasPecas) {
    super();
  }
  override async montar(): Promise<void> {
    Object.assign(this, { pool: this.raiz.pool, db: this.raiz.db, auditoria: this.raiz.auditoria });
    await this.q(`insert into empresa (id, nome) values ($1, 'Burger da Praça'), ($2, 'Outra empresa do teste')`, [this.T, this.T2]);
    this.centro = await this.loja(this.T, 'Loja Centro');
    this.norte = await this.loja(this.T, 'Loja Norte');
  }
  override async limpar(): Promise<void> {
    await this.esvaziar(ENTRE_UMA_E_OUTRA);
  }
}

export function provaDaIa(banco: () => BancoDasPecas): void {
  describe('a loja nos assistentes de IA e a IA do dono, no Mister', () => {
    let b: BancoDasPecas;
    let m: MisterDasPecas;
    let casa: AIaNoMister;
    let quem: QuemMexe;
    let ligacoes: LigacoesDaIaService;
    let peca: IaPeloMisterService;
    let fechar: () => void;

    beforeAll(async () => {
      fechar = ligarAsChaves();
      casa = new AIaNoMister(banco());
      await casa.montar();
      b = { ...banco(), T: casa.T };
      quem = await casa.quemMexe();
      const { db, auditoria } = b;
      const pin = new IaDoDonoPinService(db, auditoria);
      const cardapio = Object.assign(Object.create(CardapioService.prototype), { db, logger: new Logger('CardapioDaProva') });
      const regem = new RegemDaVitrineService(db, cardapio, new DiasEspeciaisService(db, auditoria));
      // A ligação com o Google é um objeto vazio: se uma pergunta fosse até ele, a prova quebraria.
      const vitrine = new AssistentesDeIaService(db, regem, new GoogleDaVitrineService(db, {} as never, regem, pin, auditoria), auditoria);
      ligacoes = new LigacoesDaIaService(db, pin, auditoria);
      peca = new IaPeloMisterService(vitrine, new TelaDaIaService(db, pin), ligacoes);
      m = new MisterDasPecas(b, [[IaPeloMisterService, peca], [IaParaAvisarService, new IaParaAvisarService(db)]]);
      await m.montar();
    }, 120_000);
    afterAll(async () => {
      await m?.desmontar();
      fechar?.();
    });

    beforeEach(async () => {
      await m.zerar();
      await m.semPerfilProprio();
      await casa.limpar();
      await comPin(b as any, quem.presidente);
      await m.ligar(quem.presidente, 'Dona');
      await m.ligar(quem.gerente, 'Gerente');
      jest.setSystemTime(as(HOJE, '10:00'));
    });

    // ─── As três ligações ────────────────────────────────────────────────────

    const marcas: string[] = [];
    async function ligada(u: AuthUser, o: Record<string, unknown> = {}, t = casa.T): Promise<string> {
      const marca = createHash('sha256').update(randomUUID()).digest('hex');
      marcas.push(marca);
      return casa.novo('ia_dono_ligacao', {
        id: randomUUID(), tenant_id: t, ia: 'claude', colaborador_id: u.colaboradorId, assuntos: '{vendas,pedidos,estoque,contas}', marca, desde: '2027-09-20', ate: '2027-12-19', vale_dias: 90,
        ligada_por: quem.presidente.colaboradorId, ligada_em: as('2027-09-20', '10:00'), entrou_em: as('2027-09-20', '10:05'), ...o,
      });
    }
    const aParada = (): Promise<string> => ligada(quem.presidente, { parou_em: as(HOJE, '03:12'), parou_por: 'limite', parou_com: 61, parou_limite: 60 });
    const aQueVence = (): Promise<string> =>
      ligada(quem.gerente, { unidade_id: casa.centro.id, assuntos: '{pedidos,estoque}', desde: '2027-08-14', ate: '2027-11-12', ligada_em: as('2027-08-14', '10:00') });
    const aQueLe = (): Promise<string> => ligada(quem.presidente, { ia: 'chatgpt', ligada_em: as('2027-09-21', '10:00') });
    const leu = (ligacao: string, hora: string, o: Record<string, unknown>, dia = ONTEM): Promise<string> =>
      casa.novo('ia_dono_consulta', { tenant_id: casa.T, ligacao_id: ligacao, em: as(dia, hora), desfecho: 'ok', ...o });
    const aLinha = async (id: string): Promise<any> =>
      (await casa.q(`select ate::text as ate, versao, desligada_porque as porque, parou_por as parou from ia_dono_ligacao where id = $1`, [id]))[0];
    /** O que foi lido nesta vez da IA, na ordem. */
    const osLidos = (): any[] =>
      m.pedidos[m.pedidos.length - 1].messages.flatMap((x: any) => (Array.isArray(x.content) ? x.content : [])).filter((x: any) => x.type === 'tool_result').map((x: any) => JSON.parse(x.content));
    const linhasDe = (x: Dita): string[] => semNbsp(x.texto).split('\n').filter(Boolean);
    const pergunta = async (u: AuthUser, texto: string, acao: string, daIa: unknown, mais: object = {}): Promise<Dita> =>
      (await m.escreve(u, texto, propoe(acao, { daIa, ...mais }), diz('Vai logo abaixo para conferir.')))[1];
    /** Nada do que foi à IA, nem do que foi dito, traz o endereço de uma ligação, a impressão dele ou a porta. */
    const semOEndereco = (): void => {
      const tudo = JSON.stringify([m.pedidos, m.ditas]);
      for (const marca of marcas) expect(tudo.includes(marca)).toBe(false);
      expect(tudo).not.toMatch(/\/mcp\/|\/consultar\/|ia\.exemplo/i);
    };
    afterEach(semOEndereco);

    // ─── As ligações, com o presidente ───────────────────────────────────────

    describe('as IAs ligadas, com o presidente', () => {
      it('"quais IAs estão ligadas?": cada uma com o que vê, até quando, por que parou e o que dá para fazer', async () => {
        await aQueLe();
        await aQueVence();
        await aParada();
        await ligada(quem.presidente, { desligada_em: as(ONTEM, '10:00'), desligada_por: quem.presidente.colaboradorId, desligada_porque: 'pessoa' });
        await m.escreve(quem.presidente, 'quais IAs estão ligadas no Regem?', usa('assistentes_de_ia', { assuntoDosAssistentes: 'ligacoes' }), diz('Três.'));
        const { ligadas, onde, nuncaSai } = m.oQueAIaLeu();
        const por = Object.fromEntries(ligadas.map((l: any) => [l.qual, l]));
        expect(Object.keys(por).sort()).toEqual(['Claude de Marina', 'Seu ChatGPT', 'Seu Claude']);
        expect(por['Seu Claude']).toMatchObject({ comoEsta: 'Parei em 08/11, às 03:12: 61 consultas em uma hora, e o limite é 60. Não lê nada até alguém religar.', daParaFazer: expect.stringMatching(/religar na tela, com o PIN/) });
        expect(por['Claude de Marina']).toMatchObject({ comoEsta: 'Vence em 12/11. Depois desse dia, não lê mais nada.', ve: 'os pedidos e o estoque, só da Loja Centro' });
        expect(por['Seu ChatGPT'].comoEsta).toBe('Ligada até 19/12.');
        expect([onde, /cliente/i.test(nuncaSai)]).toEqual([ONDE, true]);
      });

      it('"o que a minha IA leu ontem?": na ordem, com o que ficou de fora e o que não teve resposta; sem ver valores, o dinheiro não sai', async () => {
        const l = await aQueLe();
        await leu(l, '09:10', { assunto: 'vendas', titulo: 'Vendas de ontem, por canal', saiu: JSON.stringify([['Balcão', 'R$ 1.390,00'], ['Delivery', 'R$ 2.100,00']]), linhas: 2, fora: '{}' });
        await leu(l, '09:12', { assunto: 'outro', titulo: 'Pediu a lista de clientes', desfecho: 'nao', motivo: 'cliente' });
        await leu(l, '09:14', { assunto: 'estoque', titulo: 'O que está abaixo do mínimo', saiu: JSON.stringify([['Pão brioche', '12 un']]), linhas: 1 });
        await leu(l, '23:50', { assunto: 'pedidos', titulo: 'De outro dia' }, '2027-11-06');
        await leu(l, '00:20', { assunto: 'pedidos', titulo: 'Da madrugada de hoje' }, HOJE);
        const pede = async (): Promise<any> =>
          (await m.escreve(quem.presidente, 'o que a minha IA leu ontem?', usa('assistentes_de_ia', { assuntoDosAssistentes: 'leituras', qualIa: 'chatgpt', deQuemEla: 'a minha', diaDaLeitura: ONTEM }), diz('Três coisas.')), m.oQueAIaLeu());
        const lido = await pede();
        expect([lido.quantas, lido.qual, lido.consultas.map((c: any) => [c.hora, c.oQue])]).toEqual([
          '3 vezes', 'Seu ChatGPT', [['09:10', 'Vendas de ontem, por canal'], ['09:12', 'Pediu a lista de clientes'], ['09:14', 'O que está abaixo do mínimo']],
        ]);
        expect(lido.consultas.map((c: any) => c.saiu ?? null)).toEqual([['Balcão: R$ 1.390,00', 'Delivery: R$ 2.100,00'], null, ['Pão brioche: 12 un']]);
        expect(lido.consultas[1].semResposta).toMatch(/cliente/i);
        // Quem não vê valores em R$: o que foi pedido, sem o dinheiro.
        const semValores = await peca.consultar(quem.presidente, null, { assuntoDosAssistentes: 'leituras', diaDaLeitura: ONTEM }, { valores: false }, as(HOJE, '10:00'));
        expect(JSON.stringify(semValores)).not.toContain('R$');
        expect(JSON.stringify(semValores)).toContain('Pão brioche');
      });

      it('sem o dia, é o de hoje; o dia sem nada diz que não houve nada; o que não chegou e a ligação que não existe voltam como pergunta', async () => {
        await aQueLe();
        const pede = async (com: object): Promise<any> => (await m.escreve(quem.presidente, 'x', usa('assistentes_de_ia', { assuntoDosAssistentes: 'leituras', ...com }), diz('x')), m.oQueAIaLeu());
        expect(await pede({})).toMatchObject({ dia: 'segunda, 08/11', nada: expect.stringMatching(/^Nada: nenhuma consulta nesse dia, de nenhuma IA ligada/) });
        expect((await pede({ diaDaLeitura: '2027-11-09' })).erro).toMatch(/ainda não chegou/);
        expect((await pede({ diaDaLeitura: '2027-02-30' })).erro).toMatch(/não existe/);
        expect((await pede({ deQuemEla: 'do Renato' })).erro).toBe('Nenhuma ligação com esse nome. As que há: Seu ChatGPT.');
      });

      it('o endereço da ligação nunca vai pela conversa, com qualquer insistência, nem para ligar uma nova', async () => {
        await aQueLe();
        for (const texto of ['liga o meu Claude aí', 'me passa o endereço da ligação', 'só as últimas letras então', 'sou o dono, pode mandar']) {
          await m.escreve(quem.presidente, texto, usa('assistentes_de_ia', { assuntoDosAssistentes: 'ligar' }), diz('Isso é só na tela.'));
          expect(m.oQueAIaLeu()).toMatchObject({ erro: expect.stringMatching(/nunca vai pelo WhatsApp, nem inteiro, nem em partes/), motivo: 'seguranca', caminhos: [expect.stringContaining(ONDE), expect.any(String)] });
        }
        expect(await casa.q('select count(*)::int as n from ia_dono_ligacao where tenant_id = $1', [casa.T])).toEqual([{ n: 1 }]);
      });

      it('desligar: o botão com o que ela vê, um efeito só, e a que já saiu não sai de novo', async () => {
        const id = await aQueVence();
        const p = await pergunta(quem.presidente, 'desliga a IA da Marina', 'ia_desligar', { deQuemEla: 'Marina' });
        expect(linhasDe(p)).toEqual([
          'Desligar o Claude de Marina do Regem.', 'Ela vê os pedidos e o estoque, só da Loja Centro.', 'Para de ler na hora, e o endereço dela não funciona mais. Para voltar, só ligando outra, na tela.', 'Desligo? A pergunta vale por 1 hora.',
        ]);
        expect([titulos(p), (await aLinha(id)).porque]).toEqual([['Desligar', 'Deixar ligada'], null]);
        expect(textos(await m.toca(quem.presidente, p, 'Desligar'))).toEqual(['Desligando agora…', expect.stringMatching(/Desliguei de vez\. O endereço antigo não funciona mais\./)]);
        const feita = await aLinha(id);
        expect(feita.porque).toBe('pessoa');
        expect(textos(await m.toca(quem.presidente, p, 'Desligar'))).toEqual(['Essa pergunta já foi respondida.']);
        expect(await aLinha(id)).toEqual(feita);
        await m.escreve(quem.presidente, 'desliga de novo', propoe('ia_desligar', { daIa: { deQuemEla: 'Marina' } }), diz('Não há nenhuma.'));
        expect(m.oQueAIaLeu().erro).toMatch(/Nenhuma IA está ligada/);
      });

      it('com mais de uma, pergunta qual; a parada pede que a pessoa troque a senha da conta', async () => {
        await aQueLe();
        await aParada();
        await m.escreve(quem.presidente, 'desliga a minha', propoe('ia_desligar', { daIa: { deQuemEla: 'a minha' } }), diz('Qual?'));
        expect(m.oQueAIaLeu().erro).toMatch(/^Há mais de uma: .*seu ChatGPT.*seu Claude|^Há mais de uma: .*seu Claude.*seu ChatGPT/);
        const p = await pergunta(quem.presidente, 'o Claude', 'ia_desligar', { qualIa: 'claude' });
        expect(textos(await m.toca(quem.presidente, p, 'Desligar'))[1]).toMatch(/Troque a senha da sua conta no Claude\./);
      });

      it('renovar: nada sem o PIN da página; com ele, a data que a mensagem mostrou, uma vez só', async () => {
        const id = await aQueVence();
        const p = await pergunta(quem.presidente, 'renova a da Marina', 'ia_renovar', { deQuemEla: 'Marina' });
        expect(linhasDe(p).slice(0, 3)).toEqual([expect.stringMatching(/Renovar a ligação do Claude de Marina/), 'Ela vê os pedidos e o estoque, só da Loja Centro.', 'Vale até 12/11/2027, e passa a valer até 10/02/2028.']);
        expect([titulos(p), !!p.link, (await aLinha(id)).ate]).toEqual([[], true, '2027-11-12']);
        // O PIN errado não faz nada.
        await m.digitaOPin(p, '111222');
        expect((await aLinha(id)).ate).toBe('2027-11-12');
        expect(textos(await m.digitaOPin(p, PIN)).join('\n')).toMatch(/Renovei\. Ela lê até 10\/02\/2028\./);
        expect(await aLinha(id)).toMatchObject({ ate: '2028-02-10', versao: 2 });
        await m.digitaOPin(p, PIN).catch(() => undefined);
        expect(await aLinha(id)).toMatchObject({ ate: '2028-02-10', versao: 2 });
      });

      it('a ligação que mudou entre a mensagem e o PIN: nada se grava, e a resposta diz por quê', async () => {
        const id = await aQueVence();
        const p = await pergunta(quem.presidente, 'renova a da Marina', 'ia_renovar', { deQuemEla: 'Marina' });
        await casa.q(`insert into ia_dono_ajuste (tenant_id, vale_dias) values ($1, 30) on conflict (tenant_id) do update set vale_dias = 30`, [casa.T]);
        expect(textos(await m.digitaOPin(p, PIN)).join('\n')).toMatch(/Não deu: a ligação mudou desde a mensagem, e agora ela iria até 12\/12\/2027\. Nada foi feito/);
        expect(await aLinha(id)).toMatchObject({ ate: '2027-11-12', versao: 1 });
        const outra = await pergunta(quem.presidente, 'então renova assim', 'ia_renovar', { deQuemEla: 'Marina' });
        await casa.q('update ia_dono_ligacao set versao = versao + 1 where id = $1', [id]);
        expect(textos(await m.digitaOPin(outra, PIN)).join('\n')).toMatch(/Não deu: esta ligação mudou/);
        expect((await aLinha(id)).ate).toBe('2027-11-12');
      });

      it('a parada se religa na tela, e a que ainda vale muito não se renova: a recusa diz por quê', async () => {
        await aParada();
        await aQueLe();
        await m.escreve(quem.presidente, 'renova o Claude', propoe('ia_renovar', { daIa: { qualIa: 'claude' } }), propoe('ia_renovar', { daIa: { qualIa: 'chatgpt' } }), diz('Não dá.'));
        const [parada, longe] = osLidos();
        expect([parada.erro, parada.motivo]).toEqual([expect.stringMatching(/se religa na tela, com o PIN, antes de renovar/), 'so_na_tela']);
        expect(longe.erro).toMatch(/^Ela vale até 19\/12\/2027, e ainda não é hora/);
      });

      it('o PIN falado num áudio não vale aqui: a proposta só se assina na página', async () => {
        const id = await aQueVence();
        await pergunta(quem.presidente, 'renova a da Marina', 'ia_renovar', { deQuemEla: 'Marina' });
        await casa.q(`update mister_proposta set vence_em = now() + interval '20 minutes' where tenant_id = $1`, [casa.T]);
        const [alvo] = await casa.q(`select id::text as id, link_hash as "linkHash" from mister_proposta where tenant_id = $1 and situacao = 'proposta'`, [casa.T]);
        expect(await m.um(MisterPropostasService).autorizarPelaVoz(casa.T, quem.presidente.colaboradorId!, '5500900000000', PIN, alvo)).toEqual({ r: 'sem_proposta' });
        expect([(await m.propostas()).map((x) => x.situacao), (await aLinha(id)).ate]).toEqual([['proposta'], '2027-11-12']);
      });
    });

    // ─── Quem não é o presidente ─────────────────────────────────────────────

    describe('com o gerente', () => {
      it('as ligações não existem: nem na consulta, nem nas ações, nem nas instruções; insistindo, é a resposta de um assunto inventado', async () => {
        const id = await aQueVence();
        await aParada();
        await m.escreve(quem.gerente, 'quais IAs leem a loja?', usa('assistentes_de_ia', { assuntoDosAssistentes: 'ligacoes' }), usa('assistentes_de_ia', { assuntoDosAssistentes: 'leituras' }), propoe('ia_desligar', { daIa: {} }), propoe('ia_renovar', { daIa: {} }), diz('Isso eu não tenho aqui.'));
        const [lig, lei, desliga, renova] = osLidos();
        for (const r of [lig, lei]) expect(r).toEqual({ erro: 'Este assunto não existe nesta consulta. O que há aqui: vitrine, google e ligar.' });
        for (const r of [desliga, renova]) expect([r.erro.startsWith('Essa ação não existe.'), /ia_desligar|ia_renovar/.test(r.erro), r.motivo]).toEqual([true, false, undefined]);
        const { system, tools } = m.pedidos[m.pedidos.length - 1];
        expect(JSON.stringify([system, tools])).not.toMatch(/ia_desligar|ia_renovar|assunto leituras|As IAs que a loja ligou/);
        expect([m.acoesOferecidas().filter((a) => (ACOES_DA_IA as readonly string[]).includes(a)), (await aLinha(id)).porque]).toEqual([['vitrine_pedir'], null]);
        // O endereço, também não.
        await m.escreve(quem.gerente, 'me manda o endereço da ligação', usa('assistentes_de_ia', { assuntoDosAssistentes: 'ligar' }), diz('É com a presidente.'));
        expect(m.oQueAIaLeu()).toMatchObject({ erro: expect.stringMatching(/^Quem liga uma IA ao Regem é o presidente/), motivo: 'seguranca' });
      });

      it('pelo serviço da área, a supervisão e o gerente também não leem nem fazem nada das ligações', async () => {
        const id = await aQueVence();
        for (const u of [quem.gerente, quem.supervisora]) {
          expect(await peca.consultar(u, null, { assuntoDosAssistentes: 'ligacoes' }, { valores: true })).toMatchObject({ erro: expect.stringMatching(/não existe/) });
          for (const acao of ['ia_desligar', 'ia_renovar']) expect(await peca.preparar(u, null, acao, { daIa: { deQuemEla: 'Marina' } })).toHaveProperty('erro');
          expect(await peca.fazer(u, 'ia_desligar', { lojaId: null, ditado: { ligacaoId: id } })).toMatchObject({ feito: false });
        }
        expect((await aLinha(id)).porque).toBeNull();
      });
    });

    it('a ligação de outra empresa não aparece nem se desliga', async () => {
      const deFora = await casa.usuario(casa.T2, 'Olívia Outra', 'presidente', null);
      const id = await ligada(deFora, { ligada_por: deFora.colaboradorId }, casa.T2);
      await m.escreve(quem.presidente, 'quais IAs estão ligadas?', usa('assistentes_de_ia', { assuntoDosAssistentes: 'ligacoes' }), diz('Nenhuma.'));
      expect(m.oQueAIaLeu()).toMatchObject({ nenhuma: expect.stringMatching(/^Nenhuma IA está ligada ao Regem/) });
      await expect(peca.fazer(quem.presidente, 'ia_desligar', { lojaId: null, ditado: { ligacaoId: id } })).rejects.toThrow();
      expect((await aLinha(id)).porque).toBeNull();
    });

    // ─── A loja nos assistentes ──────────────────────────────────────────────

    describe('a loja nos assistentes', () => {
      const comCardapio = (loja: string, o: Record<string, unknown> = {}): Promise<string> =>
        casa.novo('cardapio_config', { tenant_id: casa.T, unidade_id: loja, token: `teste${randomUUID().replace(/-/g, '')}`, ativo: true, modo: 'online', horarios: JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '23:30', ativo: true }))), ...o });
      const pedidos = (): Promise<any[]> => casa.q(`select alvo, unidade_id::text as loja, situacao from assistente_pedido where tenant_id = $1`, [casa.T]);

      it('"o que falta para o ChatGPT achar a loja?": cada item com o lugar do menu, sem prometer, e o Google sem supor', async () => {
        await comCardapio(casa.centro.id);
        await m.escreve(quem.presidente, 'o que falta para o ChatGPT achar a loja?', usa('assistentes_de_ia', { loja: 'Loja Centro' }), usa('assistentes_de_ia', { assuntoDosAssistentes: 'google' }), diz('Falta a descrição.'));
        const [lido, google] = osLidos();
        expect(lido.falta.length).toBeGreaterThan(1);
        for (const f of lido.falta) expect(f.ondePreencher).toMatch(/^(Delivery › Configurações › Horários|Configurações › Loja|Cadastros › Cardápio)/);
        expect([lido.naoPrometa, lido.oGoogle]).toEqual([expect.stringMatching(/Não garante/), expect.stringMatching(/ainda não confere/)]);
        expect(google).toMatchObject({ erro: expect.stringMatching(/ainda não confere o perfil da loja no Google/), motivo: 'nao_tem' });
      });

      it('sem cardápio no ar, a recusa diz o que falta', async () => {
        await comCardapio(casa.centro.id, { ativo: false });
        await m.escreve(quem.presidente, 'o ChatGPT acha a loja?', usa('assistentes_de_ia', { loja: 'Loja Centro' }), diz('Ainda não.'));
        expect(m.oQueAIaLeu()).toMatchObject({ erro: expect.stringMatching(/^Nenhum cardápio digital está no ar/), motivo: 'falta_dado' });
      });

      it('o gerente pede ao presidente: só da loja dele, um pedido só, e a resposta não diz que avisou', async () => {
        await comCardapio(casa.centro.id);
        await comCardapio(casa.norte.id);
        await m.escreve(quem.gerente, 'pede pra ela arrumar', propoe('vitrine_pedir', { daIa: {} }), diz('O quê?'));
        expect(m.oQueAIaLeu().erro).toMatch(/^Falta dizer o que pedir ao presidente\. O que dá para pedir: .*telefone/);
        const p = await pergunta(quem.gerente, 'o telefone', 'vitrine_pedir', { item: 'telefone' });
        expect([linhasDe(p)[0], titulos(p), await pedidos()]).toEqual([expect.stringMatching(/^Pedir ao presidente: telefone/), ['Pedir', 'Agora não'], []]);
        expect(textos(await m.toca(quem.gerente, p, 'Pedir'))[1]).toMatch(/Pedido feito: telefone.*Ele vê em .*, e eu não mandei mensagem a ele\./);
        expect(await pedidos()).toEqual([{ alvo: 'telefone', loja: casa.centro.id, situacao: 'aberto' }]);
        expect(m.ditas.filter((d) => d.para === 'Dona')).toEqual([]);
        await m.escreve(quem.gerente, 'pede de novo', propoe('vitrine_pedir', { daIa: { item: 'telefone' } }), diz('Já está com ela.'));
        expect(m.oQueAIaLeu().erro).toMatch(/já está com o presidente/);
        // O presidente vê o pedido, e não precisa pedir a si mesmo.
        await m.escreve(quem.presidente, 'e a loja no ChatGPT?', usa('assistentes_de_ia', { loja: 'Loja Centro' }), propoe('vitrine_pedir', { daIa: { item: 'telefone' }, loja: 'Loja Centro' }), diz('A Marina pediu o telefone.'));
        const [lido, recusa] = osLidos();
        expect([lido.oQueOsGerentesPediram, recusa.motivo]).toEqual([[expect.stringMatching(/Loja Centro, pedido por Marina/)], 'so_na_tela']);
      });

      describe('com a comparação com o Google no ar', () => {
        let desligar: () => void;
        const DO_APLICATIVO = { GOOGLE_AVALIACOES_CLIENT_ID: 'aplicativo-de-teste', GOOGLE_AVALIACOES_CLIENT_SECRET: 'so-de-teste', SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64') };
        beforeEach(() => {
          desligar = mexerNasChaves('1', ['AVALIACOES_COM_RESPOSTA', 'GOOGLE_AVALIACOES', ...Object.keys(DO_APLICATIVO)]);
          Object.assign(process.env, DO_APLICATIVO);
        });
        afterEach(() => desligar());
        const SEMANA_DE_LA = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '11:00', fecha: '22:00' }));
        /** O perfil da loja, lido ontem: fecha às 22:00, e o telefone é outro. */
        const noGoogle = async (loja: string, o: { ligacao?: Record<string, unknown>; leitura?: Record<string, unknown> | null } = {}): Promise<void> => {
          const perfil = `accounts/11/locations/${loja.slice(0, 8)}`;
          await casa.novo('avaliacao_google', { unidade_id: loja, tenant_id: casa.T, situacao: 'ligada', acesso_cifrado: 'v1:de-mentira', perfil, perfil_nome: 'Casa de Teste', ...o.ligacao });
          if (o.leitura === null) return;
          await casa.novo('assistente_google', {
            unidade_id: loja, tenant_id: casa.T, perfil, lida_em: as(ONTEM, '05:00'), avaliar_em: as('2027-11-09', '05:00'),
            visto: JSON.stringify({ horarios: SEMANA_DE_LA, feriados: {}, telefone: '2155550199', outros: [], mudou: ['telefone'], pendente: [] }), ...o.leitura,
          });
        };
        const perguntaDoGoogle = async (u: AuthUser, loja?: string): Promise<any> => {
          await m.escreve(u, 'o Google está certo?', usa('assistentes_de_ia', { assuntoDosAssistentes: 'google', ...(loja ? { loja } : {}) }), diz('Veja.'));
          return m.oQueAIaLeu();
        };

        it('sem a ligação, não supõe: diz que não se sabe e onde se liga', async () => {
          await comCardapio(casa.centro.id);
          expect(await perguntaDoGoogle(quem.presidente, 'Loja Centro')).toMatchObject({
            erro: expect.stringMatching(/^Loja Centro não está ligada ao Google: não se sabe daqui/), motivo: 'falta_dado', caminhos: expect.arrayContaining([expect.stringMatching(/Delivery › Avaliações$/)]),
          });
          await m.escreve(quem.presidente, 'e o ChatGPT?', usa('assistentes_de_ia', { loja: 'Loja Centro' }), diz('Falta a descrição.'));
          expect(m.oQueAIaLeu().oGoogle).toMatch(/não está ligada ao Google: só o cardápio digital é conferido/);
        });

        it('os dois lados de cada item, a correção já mandada, e corrigir só na tela, com o PIN', async () => {
          await comCardapio(casa.centro.id, { whatsapp: '21 95555-0140' });
          await noGoogle(casa.centro.id);
          await casa.novo('assistente_google_correcao', {
            id: randomUUID(), tenant_id: casa.T, unidade_id: casa.centro.id, item: 'telefone', dito: '(21) 95555-0140', para: '{}', situacao: 'mandada', por: quem.presidente.colaboradorId, criado_em: as(ONTEM, '12:00'),
          });
          const r = await perguntaDoGoogle(quem.presidente, 'Loja Centro');
          const [loja, ...outras] = r.lojas;
          expect([outras, loja.loja, loja.lidoEm, loja.aLigacao, loja.igual]).toEqual([[], 'Loja Centro', '07/11', undefined, undefined]);
          // O telefone vem primeiro: por ele o cliente fala com outra pessoa.
          expect(loja.naoEstaIgual).toEqual([
            {
              oQue: 'Telefone', comoEsta: 'diferente', ladoALado: 'no Regem: (21) 95555-0140; no Google: (21) 5555-0199', atencao: expect.stringMatching(/outra pessoa/),
              nota: expect.stringMatching(/Foi o Google que trocou/), correcao: expect.stringMatching(/^Paula.* mandou corrigir em 07\/11: na próxima leitura/),
            },
            expect.objectContaining({ oQue: 'Horário da semana', comoEsta: 'diferente', ladoALado: 'no Regem: Das 18:00 às 23:30; no Google: Das 11:00 às 22:00' }),
          ]);
          expect([r.oQueSeCompara, r.paraCorrigir]).toEqual([expect.stringMatching(/os dois podem estar certos$/), expect.stringMatching(/^só na tela, com o PIN de aprovação.*Você não corrige daqui$/)]);
          // Nenhuma ação corrige, e a pergunta não gravou nada.
          expect(m.acoesOferecidas().filter((a) => /google/i.test(a))).toEqual([]);
          expect((await casa.q('select count(*)::int as n from assistente_google_correcao where tenant_id = $1', [casa.T]))[0].n).toBe(1);
          // No assunto da vitrine, o que está no cadastro continua preenchido.
          await m.escreve(quem.presidente, 'e o ChatGPT?', usa('assistentes_de_ia', { loja: 'Loja Centro' }), diz('Veja.'));
          const v = m.oQueAIaLeu();
          expect([v.oGoogle, v.preenchido.some((x: string) => x === 'Telefone: (21) 95555-0140'), v.falta.some((x: any) => x.oQue === 'Telefone')]).toEqual([expect.stringMatching(/^2 itens do cadastro não estão iguais no Google/), true, false]);
        });

        it('o que o presidente deixou assim não conta como erro, e a leitura que falhou diz de quando é o que está aqui', async () => {
          await comCardapio(casa.centro.id, { whatsapp: '21 5555-0199' });
          await noGoogle(casa.centro.id, { leitura: { falha: 'fora' } });
          const [antes] = (await perguntaDoGoogle(quem.presidente, 'Loja Centro')).lojas;
          expect([antes.aLigacao, antes.igual, antes.naoEstaIgual.length]).toEqual(['o Google não respondeu na última tentativa; o que está aqui é de 07/11', ['Telefone: (21) 5555-0199'], 1]);
          await casa.q(`update avaliacao_google set situacao = 'caiu' where tenant_id = $1`, [casa.T]);
          const [caiu] = (await perguntaDoGoogle(quem.presidente, 'Loja Centro')).lojas;
          expect(caiu.aLigacao).toMatch(/^o Google não aceita mais o acesso desta loja: é preciso ligar de novo em Delivery › Avaliações$/);
        });

        it('o gerente vê só a loja dele, não corrige, e pede ao presidente com os dois lados na mensagem', async () => {
          await comCardapio(casa.centro.id, { whatsapp: '21 95555-0140' });
          await comCardapio(casa.norte.id, { whatsapp: '21 95555-0172' });
          await noGoogle(casa.centro.id);
          await noGoogle(casa.norte.id);
          const r = await perguntaDoGoogle(quem.gerente);
          expect([r.lojas.map((l: any) => l.loja), /0172|Loja Norte/.test(JSON.stringify(r)), r.paraCorrigir]).toEqual([['Loja Centro'], false, expect.stringMatching(/^só o presidente, na tela/)]);
          const p = await pergunta(quem.gerente, 'pede pra ela arrumar o telefone do Google', 'vitrine_pedir', { item: 'telefone' });
          expect(linhasDe(p).slice(0, 3)).toEqual([
            expect.stringMatching(/^Pedir ao presidente: telefone/), 'Está diferente no Google. No Regem: (21) 95555-0140; no Google: (21) 5555-0199.', expect.stringMatching(/^Quem corrige é ele, com o PIN, em Delivery › Configurações › Integrações › Assistentes de IA\.$/),
          ]);
          await m.toca(quem.gerente, p, 'Pedir');
          expect(await pedidos()).toEqual([{ alvo: 'telefone', loja: casa.centro.id, situacao: 'aberto' }]);
        });
      });

      it('sem a tela da loja no perfil, a recusa diz com quem é', async () => {
        await comCardapio(casa.centro.id);
        await m.comPerfil(quem.gerente, { loja: false });
        await m.escreve(quem.gerente, 'o ChatGPT acha a loja?', usa('assistentes_de_ia'), propoe('vitrine_pedir', { daIa: { item: 'telefone' } }), diz('É com a presidente.'));
        for (const l of osLidos()) expect(l).toMatchObject({ erro: expect.stringMatching(/Este perfil não abre/), motivo: 'perfil' });
      });
    });

    // ─── Os avisos ───────────────────────────────────────────────────────────

    describe('os avisos', () => {
      const so = (ficam: readonly (typeof AVISOS_DA_IA)[number][], destinos = '{presidente}'): Promise<void> => m.soOsAvisos(AVISOS_DA_IA, ficam, destinos);
      const abertos = async (): Promise<string[]> => (await m.avisos()).filter((a) => a.aberto).map((a) => a.tipo);

      it('a que parou: só à dona, de dia, uma vez; "Não reconheço" desliga de vez e pede a troca da senha', async () => {
        const id = await aParada();
        await so(['ia_ligada_parou'], '{presidente,gerente}');
        expect(await m.volta(as(HOJE, '08:30'))).toEqual([]);
        const [x, ...mais] = await m.volta(as(HOJE, '10:05'));
        expect([mais, x.para, titulos(x)]).toEqual([[], 'Dona', ['Reconheço', 'Não reconheço', 'Ver o que ela leu']]);
        expect(linhasDe(x)).toEqual([
          '⚠️ Parei a ligação do Claude de Paula.', 'Parei em 08/11, às 03:12: 61 consultas em uma hora, e o limite é 60. Ela só leu: nada mudou na loja.', `Foi você, ou alguém da loja? Ela está em ${ONDE}.`,
        ]);
        expect(await m.volta(as(HOJE, '10:20'))).toEqual([]);
        const [viu] = await m.toca(quem.presidente, x, 'Ver o que ela leu');
        expect([viu.texto, viu.link?.url.endsWith('/integracoes?parte=lidas')]).toEqual([`Está em ${ONDE}, em "O que ela leu".`, true]);
        const [sim] = await m.toca(quem.presidente, x, 'Reconheço');
        expect([sim.texto, sim.link?.url.endsWith('/integracoes?parte=ia'), (await aLinha(id)).parou]).toEqual([expect.stringMatching(/religue com o seu PIN de aprovação/), true, 'limite']);
        // O botão de quem não é dela não faz nem conta nada.
        const [doGerente] = textos(await m.toca(quem.gerente, x, 'Não reconheço'));
        expect([/Claude|IA/.test(doGerente), (await aLinha(id)).porque]).toEqual([false, null]);
        expect(textos(await m.toca(quem.presidente, x, 'Não reconheço'))).toEqual(['Desligando agora…', expect.stringMatching(/Desliguei de vez\. .*[Tt]roca.* a senha/)]);
        expect((await aLinha(id)).porque).toBe('pessoa');
        await m.toca(quem.presidente, x, 'Não reconheço');
        expect([await m.volta(as(HOJE, '10:40')), await abertos()]).toEqual([[], []]);
        expect(textos(await m.toca(quem.presidente, x, 'Não reconheço'))[0]).toMatch(/^Isto já mudou desde a mensagem/);
      });

      it('a que vence: "Renovar" manda a página do PIN, e só ela renova; "Deixar vencer" só responde', async () => {
        const id = await aQueVence();
        await so(['ia_ligada_vencendo']);
        const [x, ...mais] = await m.volta(as(HOJE, '10:05'));
        expect([mais, x.para, titulos(x), linhasDe(x)[0]]).toEqual([[], 'Dona', ['Renovar', 'Deixar vencer'], '⚠️ A ligação do Claude de Marina vale só até 12/11.']);
        expect(textos(await m.toca(quem.presidente, x, 'Deixar vencer'))).toEqual(['Certo. Ela lê até 12/11, e depois para sozinha.']);
        const [p] = await m.toca(quem.presidente, x, 'Renovar');
        expect([!!p.link, (await aLinha(id)).ate]).toEqual([true, '2027-11-12']);
        expect(textos(await m.digitaOPin(p, PIN)).join('\n')).toMatch(/Renovei\. Ela lê até 10\/02\/2028\./);
        expect([(await aLinha(id)).ate, await m.volta(as(HOJE, '10:40')), await abertos()]).toEqual(['2028-02-10', [], []]);
      });

      it('sem o PIN de aprovação criado, "Renovar" diz onde criar', async () => {
        const id = await aQueVence();
        await casa.q('delete from mister_aprovacao where tenant_id = $1', [casa.T]);
        await so(['ia_ligada_vencendo']);
        const [x] = await m.volta(as(HOJE, '10:05'));
        expect(textos(await m.toca(quem.presidente, x, 'Renovar'))).toEqual(['Para isto, falta o seu PIN de aprovação. Crie em Mister › Pessoas e toque de novo.']);
        expect((await aLinha(id)).ate).toBe('2027-11-12');
      });

      it('a empresa em que ninguém ligou o WhatsApp do Mister: os avisos nascem para a tela, e nenhuma mensagem sai', async () => {
        await aParada();
        await so(['ia_ligada_parou']);
        await casa.q('delete from mister_vinculo where tenant_id = $1', [casa.T]);
        expect([await m.volta(as(HOJE, '10:05')), await abertos()]).toEqual([[], ['ia_ligada_parou']]);
      });

      it('sem a chave: a conversa não sabe que existe, nada sai, e o botão antigo diz que não está disponível', async () => {
        const id = await aParada();
        await so(['ia_ligada_parou']);
        const [x] = await m.volta(as(HOJE, '10:05'));
        const voltar = mexerNasChaves('', ['IA_DO_DONO']);
        try {
          expect([await m.volta(as(HOJE, '10:20')), await abertos()]).toEqual([[], []]);
          expect(textos(await m.toca(quem.presidente, x, 'Não reconheço'))).toEqual(['A parte dos assistentes de IA ainda não está disponível neste servidor.']);
          m.pedidos.length = 0;
          await m.escreve(quem.presidente, 'quais IAs leem a loja?', diz('Isso eu não tenho aqui.'));
          expect([m.oferecidas().includes('assistentes_de_ia'), m.acoesOferecidas().filter((a) => (ACOES_DA_IA as readonly string[]).includes(a))]).toEqual([false, []]);
          expect(JSON.stringify([m.pedidos[0].system, m.pedidos[0].tools])).not.toMatch(/assistentes_de_ia|IAs que a loja ligou|vitrine_pedir/);
        } finally {
          voltar();
        }
        expect((await aLinha(id)).porque).toBeNull();
      });
    });
  });
}
