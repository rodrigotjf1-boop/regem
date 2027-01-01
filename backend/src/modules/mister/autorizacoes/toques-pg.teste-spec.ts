import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso, FUSO_OPERACAO, somarDias } from '../../../common/data';
import { instanteDoRelogio } from '../../../common/relogio-no-fuso';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { ProdutoService } from '../../produto/produto.service';
import { MisterAvisosService } from '../mister-avisos.service';
import { botaoValeParado, MisterEntradaService, type QuemTocou } from '../mister-entrada.service';
import { MisterFerramentasService } from '../mister-ferramentas.service';
import { MisterNumeroService } from '../mister-numero.service';
import { MisterParaVoceService } from '../mister-para-voce.service';
import { MisterPropostasService } from '../mister-propostas.service';
import { MisterRelatoriosService } from '../mister-relatorios.service';
import { MisterTravasService } from '../mister-travas.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { doDiaNoResumo } from './aviso.leitura';
import { AutorizacoesPeloMisterService } from './pelo-mister.service';
import { ligarOWhatsapp, notaComRecado, respondeu } from './perguntas-pg.teste-spec';
import { PROCEDIMENTO_DE_ASSINAR } from './proposta';
import { comPin, dar, desligarONumero, liameLigado, ligarONumero, lojaPronta, naPorta, PIN, planoAcabando, porForaDaGuarda, produtoVoltou, type LojaPronta, type Portas } from './semente.teste-spec';
import { AutorizacoesToquesService } from './toques.service';
import { TEXTOS_DO_TOQUE as T } from './toques';
import { AutorizacoesUsoService } from './uso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Os botões de cada mensagem das autorizações (AG12, SQ3), com Postgres e o aplicativo inteiro. Só o WhatsApp é simulado. Roda por
// `autorizacoes-pg.spec.ts`.

type Saiu = { para: string; texto: string; botoes: { id: string; titulo: string }[]; link: string | null };

export function provaDosToques(bancada: () => Bancada): void {
  describe('os botões de cada mensagem', () => {
    let b: Bancada;
    let p: Portas;
    let toques: AutorizacoesToquesService;
    let avisos: MisterAvisosService;
    let propostas: MisterPropostasService;
    let uso: AutorizacoesUsoService;
    let enviar: jest.SpyInstance;
    let hoje = dataNoFuso(new Date());
    const as = (hora: string, dias = 0): Date => instanteDoRelogio(`${somarDias(hoje, dias)}T${hora}`, FUSO_OPERACAO)!;
    const db = () => b.app.get<DrizzleDB>(DRIZZLE, { strict: false });

    beforeAll(async () => {
      b = bancada();
      p = naPorta(b);
      toques = b.peca(AutorizacoesToquesService);
      avisos = b.peca(MisterAvisosService);
      propostas = b.peca(MisterPropostasService);
      uso = b.peca(AutorizacoesUsoService);
      await ligarONumero(b);
    });
    afterAll(() => desligarONumero(b));
    beforeEach(() => {
      hoje = dataNoFuso(new Date());
      enviar = jest.spyOn(b.peca(MisterNumeroService), 'enviar').mockResolvedValue({ wamid: null } as any);
      jest.spyOn(b.peca(MisterNumeroService), 'semJanela').mockResolvedValue(false);
      jest.spyOn(b.peca(MisterTravasService), 'pedirVez').mockResolvedValue({ pode: true } as any);
    });
    afterEach(() => jest.restoreAllMocks());

    interface Casa extends CasaDeTeste {
      l: LojaPronta[];
      fone: string;
      quem: QuemTocou;
    }
    const comoQuem = (u: AuthUser, telefone: string, wamid: string | null = 'wamid.1'): QuemTocou => ({
      telefone, wamid, vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId, unidadeId: u.unidadeId ?? null, nivel: u.categoria as any, empresa: 'Casa' }],
    });
    async function casaPronta(lojas = 1): Promise<Casa> {
      const casa = await b.novaCasa(lojas);
      const l: LojaPronta[] = [];
      for (let i = 0; i < lojas; i++) l.push(await lojaPronta(b, casa, i));
      await b.inserir('integracao', { tenant_id: casa.tenantId, unidade_id: l[0].id, canal: '99food', ativo: true });
      await comPin(b, casa.presidente);
      const fone = await ligarOWhatsapp(b, casa.presidente);
      enviar.mockClear();
      return { ...casa, l, fone, quem: comoQuem(casa.presidente, fone) };
    }
    /** O que saiu pelo WhatsApp, sem os avisos de segurança de quem acabou de ligar o telefone e criar o PIN. */
    const saiu = (): Saiu[] =>
      enviar.mock.calls.map(([para, m]) => ({ para, texto: String(m.texto ?? JSON.stringify(m)), botoes: m.botoes ?? [], link: m.link?.url ?? null })).filter((x) => !/ligado ao Mister|PIN de aprovação de/.test(x.texto));
    const ultima = (): Saiu => saiu()[saiu().length - 1];
    const titulos = (s: Saiu) => s.botoes.map((x) => x.titulo);
    /** Toca no botão com este nome, na última mensagem que o tem. */
    async function toca(c: Casa, titulo: string, agora?: Date, quem = c.quem): Promise<Saiu[]> {
      const alvo = [...saiu()].reverse().flatMap((s) => s.botoes).find((x) => x.titulo === titulo);
      if (!alvo) throw new Error(`nenhuma mensagem tem o botão "${titulo}": ${JSON.stringify(saiu().map(titulos))}`);
      const antes = saiu().length;
      expect(await toques.tocou(alvo.id, quem, agora)).toBe(true);
      return saiu().slice(antes);
    }
    const aviso = async (c: CasaDeTeste, tipo: string) => (await b.q('select * from mister_aviso where tenant_id = $1 and tipo = $2 order by aberto_em desc limit 1', [c.tenantId, tipo]))[0];
    const vivas = (c: CasaDeTeste) => b.q('select id::text as id, tipo, limite, frase from mister_autorizacao where tenant_id = $1 and fim is null order by assinada_em, id', [c.tenantId]);
    /** Até a proposta do PIN ter um desfecho, e a pessoa ser avisada dele: ela executa logo depois do toque, sem segurar a página. */
    async function desfecho(c: CasaDeTeste): Promise<any> {
      for (let i = 0; i < 200; i++) {
        const [x] = await b.q('select id::text as id, situacao, resultado, parametros from mister_proposta where tenant_id = $1 and procedimento = $2 order by criada_em desc limit 1', [c.tenantId, PROCEDIMENTO_DE_ASSINAR]);
        if (['recusada', 'vencida'].includes(x?.situacao) || (['feita', 'nao_deu'].includes(x?.situacao) && saiu().some((s) => s.texto.includes(x.resultado)))) return x;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error('a proposta da assinatura não fechou');
    }
    const codigoDe = (url: string | null): string => /\/m\/([A-Za-z0-9_-]{32})$/.exec(String(url))![1];

    describe('a oferta', () => {
      async function comOferta(): Promise<Casa> {
        const c = await casaPronta();
        await respondeu(b, c, c.l[0].id, c.presidente);
        await avisos.volta([c.tenantId], as('10:00'));
        expect(titulos(ultima())).toEqual(['Ver a frase', 'Agora não', 'Não ofereça mais']);
        return c;
      }

      it('"Ver a frase" não assina nada: abre a página, e só o PIN dela faz valer', async () => {
        const c = await comOferta();
        const [m] = await toca(c, 'Ver a frase');
        expect(m.texto).toMatch(/^Sempre que uma nota ficar 10 minutos sem resposta da SEFAZ, o Mister pode perguntar de novo à SEFAZ o que deu\. Até 10 por dia\. Vale até /);
        expect(m.texto).toMatch(/Para valer, assine com o seu PIN nesta página, até as \d\d:\d\d\.$/);
        expect(await vivas(c)).toEqual([]);

        const pagina = await propostas.verPeloLink(codigoDe(m.link));
        expect(pagina).toMatchObject({ estado: 'proposta', titulo: 'Assinar esta autorização?', botao: 'Assinar', pin: { tipo: 'aprovacao' } });
        expect(pagina.itens[0]).toBe(m.texto.split('\n\n')[0]);
        expect(pagina.pedidoPor).not.toContain('(presidente)');

        expect((await propostas.autorizarPeloLink(codigoDe(m.link), '111111')).erro).toBeTruthy();
        expect(await vivas(c)).toEqual([]);
        await propostas.autorizarPeloLink(codigoDe(m.link), PIN);
        expect(await desfecho(c)).toMatchObject({ situacao: 'feita', resultado: expect.stringMatching(/^Valendo até \d\d\/\d\d\/\d{4}\. Conto no resumo do dia sempre que eu usar\.$/) });
        expect(await vivas(c)).toMatchObject([{ tipo: 'nota', limite: 10, frase: pagina.itens[0] }]);
        // Repetido, o botão diz como está, e a página já respondida não assina de novo.
        expect((await toca(c, 'Ver a frase'))[0].texto).toMatch(/^Isto mudou desde a mensagem\. "Consultar a nota de novo" vale até /);
        await propostas.autorizarPeloLink(codigoDe(m.link), PIN);
        expect(await vivas(c)).toHaveLength(1);
      });

      it('"Agora não" e "Não ofereça mais" ficam guardados, e a mesma não volta', async () => {
        const c = await comOferta();
        expect((await toca(c, 'Agora não'))[0].texto).toBe(T.depois);
        expect(await b.q('select situacao from mister_autorizacao_oferta where tenant_id = $1', [c.tenantId])).toEqual([{ situacao: 'agora_nao' }]);

        const d = await comOferta();
        expect((await toca(d, 'Não ofereça mais'))[0].texto).toBe(T.nunca);
        expect(await b.q('select situacao, volta_em from mister_autorizacao_oferta where tenant_id = $1', [d.tenantId])).toEqual([{ situacao: 'nunca', volta_em: null }]);
        enviar.mockClear();
        await avisos.volta([d.tenantId], as('10:00', 8));
        expect(saiu()).toEqual([]);
      });

      it('o mesmo botão vale pelo WhatsApp e por Mister › Para você', async () => {
        const c = await comOferta();
        const { id } = await aviso(c, 'autorizacao_oferta');
        const [frase, depois] = ultima().botoes;
        // Na tela, a resposta é o eco do que iria pelo WhatsApp: aqui, o envio é simulado.
        await b.peca(MisterParaVoceService).tocar(c.presidente, `aviso:${id}`, frase.id);
        expect(ultima()).toMatchObject({ texto: expect.stringContaining('assine com o seu PIN nesta página'), link: expect.stringMatching(/\/m\//) });
        expect(await b.peca(MisterEntradaService).receber({ telefone: c.fone, texto: 'Agora não', botaoId: depois.id, wamid: `wamid.${randomUUID()}` })).toBe('respondeu_proposta');
        expect(ultima()).toMatchObject({ para: c.fone, texto: T.depois });
        expect(await vivas(c)).toEqual([]);
      });

      it('sem o PIN de aprovação, diz onde criar, e nada fica esperando', async () => {
        const c = await comOferta();
        await b.q('delete from mister_aprovacao where colaborador_id = $1', [c.presidente.colaboradorId]);
        expect((await toca(c, 'Ver a frase'))[0]).toMatchObject({ texto: expect.stringContaining('em Mister › Pessoas'), link: null });
        expect(await b.q('select id from mister_proposta where tenant_id = $1 and procedimento = $2', [c.tenantId, PROCEDIMENTO_DE_ASSINAR])).toEqual([]);
      });
    });

    describe('a véspera', () => {
      async function comVespera(chegou = true): Promise<Casa & { a: string }> {
        const c = await casaPronta();
        await planoAcabando(b, c, c.l[0].id, await liameLigado(b, c, c.l[0].id), 6);
        const a = (await dar(p, c.presidente, { tipo: 'plano', lojas: [c.l[0].id], limite: 1 })).id;
        if (!chegou) enviar.mockRejectedValue(new Error('a Meta não respondeu'));
        await avisos.volta([c.tenantId], as('12:00'));
        enviar.mockResolvedValue({ wamid: null } as any);
        return { ...c, a };
      }
      const pediu = async (c: CasaDeTeste) => (await b.q('select id from marketing_pedido_plano where tenant_id = $1', [c.tenantId])).length;

      it('"Não desta vez" dispensa só este, sem parar a autorização', async () => {
        const c = await comVespera();
        expect(titulos(ultima())).toEqual(['Não desta vez', 'Parar de vez', 'Está certo']);
        expect((await toca(c, 'Não desta vez', as('12:10')))[0].texto).toBe(T.destaNao);
        expect((await uso.volta([c.tenantId], as('10:00', 1))).usou).toBe(0);
        expect(await vivas(c)).toHaveLength(1);
        // Mudou de ideia no mesmo aviso: ele diz o que ficou.
        expect((await toca(c, 'Está certo', as('12:11')))[0].texto).toBe(T.jaDispensou);
      });

      it('"Parar de vez" para sem o PIN, e vale também com o Mister parado', async () => {
        const c = await comVespera();
        const [parar, certo] = ['Parar de vez', 'Está certo'].map((t) => ultima().botoes.find((x) => x.titulo === t)!.id);
        // O Mister parado (o "pare" da empresa) não trata botão nenhum, menos os que o seguram.
        expect([botaoValeParado(parar), botaoValeParado(certo)]).toEqual([true, false]);
        expect((await toca(c, 'Parar de vez', as('12:10')))[0].texto).toBe(T.parei);
        expect(await vivas(c)).toEqual([]);
        expect((await toca(c, 'Parar de vez', as('12:11')))[0].texto).toBe(T.jaEstavaParada);
        expect((await toca(c, 'Está certo', as('12:12')))[0].texto).toBe(T.mudou('Ela está parada, e eu pergunto toda vez.'));
      });

      it('"Está certo" combina; quando o aviso não chegou a tempo, é ele que libera', async () => {
        const c = await comVespera();
        expect((await toca(c, 'Está certo', as('12:10')))[0].texto).toBe('Combinado. Amanhã, às 10:00, eu peço.');
        expect((await uso.volta([c.tenantId], as('10:00', 1))).usou).toBe(1);
        expect((await toca(c, 'Não desta vez', as('10:05', 1)))[0].texto).toBe(T.jaPedi);

        const d = await comVespera(false);
        await avisos.volta([d.tenantId], as('10:31', 1));
        expect(titulos(ultima())).toEqual(['Pode pedir', 'Não desta vez', 'Parar de vez']);
        expect((await uso.volta([d.tenantId], as('10:32', 1))).usou).toBe(0);
        // No WhatsApp, liberar espera o PIN da sessão, quando a empresa o usa.
        const sessao = jest.spyOn(propostas, 'sessaoPendente').mockResolvedValue(true);
        expect(await toca(d, 'Pode pedir', as('10:33', 1))).toEqual([]);
        expect((await uso.volta([d.tenantId], as('10:34', 1))).usou).toBe(0);
        sessao.mockResolvedValue(false);
        expect((await toca(d, 'Pode pedir', as('10:35', 1)))[0].texto).toBe(T.vouPedir);
        expect((await uso.volta([d.tenantId], as('10:36', 1))).usou).toBe(1);
        expect(await pediu(d)).toBe(1);
      });
    });

    describe('acabar, parar sozinha, o pedido e o recado', () => {
      it('"Renovar" leva à mesma frase com a data nova, e a que já foi renovada diz como está', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'teste', lojas: [c.l[0].id], limite: 3, dias: 30 });
        await porForaDaGuarda(b, `de = de - 25, ate = ate - 25 where id = '${id}'`);
        await avisos.volta([c.tenantId], as('12:00'));
        expect(titulos(ultima())).toEqual(['Renovar', 'Deixar acabar']);
        const [m] = await toca(c, 'Renovar', as('12:05'));
        expect(m.texto).toContain('Até 3 por dia. Vale até ');
        expect((await b.q('select parametros from mister_proposta where tenant_id = $1 and procedimento = $2', [c.tenantId, PROCEDIMENTO_DE_ASSINAR]))[0].parametros).toMatchObject({ acao: 'renovar', antigaId: id, limite: 3, dias: 30 });
        expect((await toca(c, 'Deixar acabar', as('12:06')))[0].texto).toBe(T.deixaAcabar);
        await avisos.volta([c.tenantId], as('12:07'));
        expect(await aviso(c, 'autorizacao_acabando')).toMatchObject({ situacao: expect.not.stringMatching(/^aberto$/) });
        // Renovada pela página, o botão da mensagem velha diz como está.
        await propostas.autorizarPeloLink(codigoDe(m.link), PIN);
        expect(await desfecho(c)).toMatchObject({ situacao: 'feita' });
        expect(await vivas(c)).toMatchObject([{ tipo: 'teste', limite: 3 }]);
        expect((await toca(c, 'Renovar', as('12:08')))[0].texto).toMatch(/^Isto mudou desde a mensagem\. ".+" vale até /);
      });

      it('a que parou sozinha só volta pela página do PIN', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 5 });
        await b.q(`update mister_autorizacao set fim = 'falhas', fim_em = clock_timestamp(), versao = versao + 1 where id = $1`, [id]);
        await avisos.volta([c.tenantId], as('12:00'));
        expect(titulos(ultima())).toEqual(['Assinar de novo', 'Depois']);
        expect((await toca(c, 'Depois'))[0].texto).toBe(T.ficaParada);
        const [m] = await toca(c, 'Assinar de novo');
        expect(await vivas(c)).toEqual([]);
        await propostas.autorizarPeloLink(codigoDe(m.link), PIN);
        expect(await desfecho(c)).toMatchObject({ situacao: 'feita', parametros: { acao: 'voltar', antigaId: id } });
        expect(await vivas(c)).toMatchObject([{ tipo: 'nota', limite: 5 }]);
      });

      it('o gerente pede, o presidente vê a frase daquela loja; o botão dele não serve ao gerente', async () => {
        const c = await casaPronta(2);
        const loja = c.lojas[0].id;
        const gerente = await b.pessoa(c, 'gerente', { loja });
        const fone = await ligarOWhatsapp(b, gerente);
        const doGerente = comoQuem(gerente, fone);
        // O botão que a conversa do gerente mostra (`pedir.<tipo>:<loja>`).
        expect(await toques.tocou(`aut:pedir.impressao:${loja}`, doGerente)).toBe(true);
        expect(ultima()).toMatchObject({ para: fone, texto: 'Pedido. Enquanto ele não assina, eu continuo perguntando a você.' });
        // O que é só do presidente não tem botão de pedir, e a loja de outra pessoa não abre.
        expect(await toques.tocou(`aut:pedir.plano:${loja}`, doGerente)).toBe(false);
        await toques.tocou(`aut:pedir.impressao:${c.lojas[1].id}`, doGerente);
        expect(ultima().texto).toBe('Loja desconhecida.');

        enviar.mockClear();
        await avisos.volta([c.tenantId], as('12:00'));
        expect(titulos(ultima())).toEqual(['Ver a frase', 'Agora não']);
        expect((await toca(c, 'Ver a frase', undefined, doGerente))[0]).toMatchObject({ para: fone, texto: T.naoESeu });
        expect((await toca(c, 'Ver a frase'))[0].texto).toContain('reiniciar a impressão dela');
        expect((await toca(c, 'Agora não'))[0].texto).toBe(T.depoisDoGerente);
        expect(await b.q(`select situacao from mister_autorizacao_oferta where tenant_id = $1 and de = 'gerente'`, [c.tenantId])).toEqual([{ situacao: 'agora_nao' }]);
      });

      it('o recado da nota: "Ver a nota" leva à lista, e nada é usado', async () => {
        const c = await casaPronta();
        await dar(p, c.presidente, { tipo: 'religar', lojas: [c.l[0].id], limite: 5 });
        await notaComRecado(b, c, c.l[0].id, 'O produto voltou ao estoque: religar todos os produtos nos aplicativos');
        await avisos.volta([c.tenantId], as('12:00'));
        expect(titulos(ultima())).toEqual(['Ver a nota', 'Certo']);
        expect((await toca(c, 'Ver a nota'))[0]).toMatchObject({ texto: T.aNota, link: expect.stringMatching(/\/operacao\?aba=notas$/) });
        expect((await toca(c, 'Certo'))[0].texto).toBe(T.nadaMudou);
        expect(await b.q('select id from mister_autorizacao_uso where tenant_id = $1', [c.tenantId])).toEqual([]);
      });
    });

    describe('"não era para fazer"', () => {
      it('pergunta o porquê no produto religado, e "Pausar de novo" pausa nos mesmos aplicativos', async () => {
        const c = await casaPronta();
        await dar(p, c.presidente, { tipo: 'religar', lojas: [c.l[0].id], limite: 5 });
        const produto = await produtoVoltou(b, c, c.l[0].id);
        const id = await usoFeito(c, 'religar', { produtoId: produto.produtoId, aplicativos: ['ifood', 'food99'] }, 'X-Burger');
        await toques.tocou(`aut:nao_era:${id}`, c.quem);
        expect(ultima()).toMatchObject({ texto: 'Entendi. Por que não era para religar: X-Burger?' });
        expect(titulos(ultima())).toEqual(['O estoque errou', 'Não queria vender', 'Outro motivo']);
        expect(await b.q('select nao_era from mister_autorizacao_uso where id = $1', [id])).toEqual([{ nao_era: null }]);
        // "Pausar de novo" só existe depois de a pessoa dizer que não era.
        await toques.tocou(`aut:pausar:${id}`, c.quem);
        expect(ultima().texto).toBe(T.passouDaHora);

        expect((await toca(c, 'O estoque errou'))[0]).toMatchObject({ texto: `Guardado. ${T.continuaAVenda}` });
        expect(await b.q('select nao_era from mister_autorizacao_uso where id = $1', [id])).toEqual([{ nao_era: 'estoque_errado' }]);
        const pausa = jest.spyOn(b.peca(ProdutoService), 'pausaDoCanal').mockResolvedValue({} as any);
        expect((await toca(c, 'Pausar de novo'))[0].texto).toBe(T.pausei);
        expect(pausa.mock.calls.map((x) => x[2])).toEqual(['ifood', 'food99']);
        // No dia seguinte, o produto pode ter mudado: o botão velho não mexe nele.
        expect((await toca(c, 'Pausar de novo', new Date(Date.now() + 25 * 3_600_000)))[0].texto).toBe(T.passouDaHora);
        expect(pausa).toHaveBeenCalledTimes(2);
      });

      it('o segundo em 30 dias para a autorização, e ele diz isso', async () => {
        const c = await casaPronta();
        await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 5 });
        for (const n of [1, 2]) await toques.tocou(`aut:nao_era:${await usoFeito(c, 'nota', {}, `Nota ${n}`)}`, c.quem);
        expect(saiu().map((s) => s.texto)).toEqual(['Guardado.', expect.stringContaining('parei de fazer isso sozinho')]);
        expect(await vivas(c)).toEqual([]);
      });

      it('o uso de outra empresa não é desta pessoa, e o da outra loja não aparece ao gerente', async () => {
        const c = await casaPronta(2);
        const d = await casaPronta();
        await dar(p, d.presidente, { tipo: 'nota', lojas: [d.l[0].id], limite: 5 });
        expect(await toques.tocou(`aut:nao_era:${await usoFeito(d, 'nota', {}, 'Nota 1')}`, c.quem)).toBe(false);
        const outra = c.lojas[1].id;
        await dar(p, c.presidente, { tipo: 'nota', lojas: [outra], limite: 5 });
        const id = await usoFeito(c, 'nota', {}, 'Nota 2', outra);
        await toques.tocou(`aut:nao_era:${id}`, comoQuem(await b.pessoa(c, 'gerente', { loja: c.lojas[0].id }), '5511900000001'));
        expect(ultima().texto).toBe('Autorização não encontrada.');
        expect(await b.q('select nao_era from mister_autorizacao_uso where id = $1', [id])).toEqual([{ nao_era: null }]);
      });
    });

    describe('depois do resumo do dia', () => {
      const escopo = (u: AuthUser) => b.peca(MisterFerramentasService).escopoDaTela(u.tenantId, u.colaboradorId);

      it('diz cada um, com os botões; o gerente não lê o que é só do presidente', async () => {
        const c = await casaPronta(2);
        const loja = c.lojas[0].id;
        const gerente = await b.pessoa(c, 'gerente', { loja });
        await dar(p, c.presidente, { tipo: 'nota', lojas: c.lojas.map((l) => l.id), limite: 5 });
        await planoAcabando(b, c, loja, await liameLigado(b, c, loja), 6);
        await dar(p, c.presidente, { tipo: 'plano', lojas: [loja], limite: 1 });
        await usoFeito(c, 'nota', {}, 'Nota 501', loja);
        await usoFeito(c, 'plano', {}, 'Plano que acaba em breve', loja);

        await toques.depoisDoResumo((await escopo(c.presidente))!, c.fone, hoje);
        expect(ultima().texto).toMatch(/^O que eu fiz sem perguntar hoje:\n• Plano que acaba em breve: pedi às \d\d:\d\d, .+\n• Nota 501: perguntei às \d\d:\d\d, /);
        expect(titulos(ultima())).toEqual(['Ver no Regem', 'Não era para fazer']);
        expect((await toca(c, 'Não era para fazer'))[0]).toMatchObject({ texto: expect.stringMatching(/^Qual deles não era para fazer\?\n1\. /) });
        expect(titulos(ultima())).toEqual(['Número 1', 'Número 2']);
        expect((await toca(c, 'Ver no Regem'))[0].link).toMatch(/\/mister\?parte=autorizacoes$/);

        enviar.mockClear();
        const g = (await escopo(gerente))!;
        await toques.depoisDoResumo(g, '5511900000002', hoje);
        expect(saiu()).toHaveLength(1);
        expect(ultima().texto).toMatch(/^O que eu fiz sem perguntar hoje:\n• Nota 501: perguntei às \d\d:\d\d/);
        expect(ultima().texto).not.toContain('Plano');
        expect(await doDiaNoResumo(db(), g, hoje)).toBe('Sem perguntar, com a autorização assinada: perguntei 1 vez à SEFAZ.');
        expect(await doDiaNoResumo(db(), (await escopo(c.presidente))!, hoje)).toContain('pedi o próximo plano de postagens');
      });

      it('sem uso, com "só na hora" e pela conexão por QR Code, não vai nada a mais', async () => {
        const c = await casaPronta();
        const e = (await escopo(c.presidente))!;
        await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 5 });
        await toques.depoisDoResumo(e, c.fone, hoje);
        await usoFeito(c, 'nota', {}, 'Nota 1');
        jest.spyOn(b.peca(MisterNumeroService), 'semJanela').mockResolvedValue(true);
        await toques.depoisDoResumo(e, c.fone, hoje);
        jest.spyOn(b.peca(MisterNumeroService), 'semJanela').mockResolvedValue(false);
        await p.salvarAjustes(c.presidente, { contar: 'hora' });
        await toques.depoisDoResumo(e, c.fone, hoje);
        expect(saiu()).toEqual([]);
        // Está ligado a quem manda o resumo.
        expect((b.peca(MisterRelatoriosService) as any).depoisDoResumo).toBeInstanceOf(Function);
      });
    });

    describe('a página do PIN', () => {
      async function comLink(): Promise<Casa & { codigo: string }> {
        const c = await casaPronta();
        const e = (await b.peca(MisterFerramentasService).escopoDaTela(c.tenantId, c.presidente.colaboradorId))!;
        const r = await b.peca(AutorizacoesPeloMisterService).paraAssinar(e, { acao: 'nova', tipo: 'teste', lojas: [c.l[0].id] });
        if (r.que !== 'pronta') throw new Error(r.texto);
        return { ...c, codigo: codigoDe(await propostas.enviarLink(r.propostaId, c.presidente.colaboradorId, c.fone, r.texto)) };
      }

      it('a frase que mudou no meio não é assinada por ela', async () => {
        const c = await comLink();
        await dar(p, c.presidente, { tipo: 'teste', lojas: [c.l[0].id], limite: 1 });
        await propostas.autorizarPeloLink(c.codigo, PIN);
        expect(await desfecho(c)).toMatchObject({ situacao: 'nao_deu', resultado: expect.stringContaining('já vale') });
        expect(await vivas(c)).toMatchObject([{ tipo: 'teste', limite: 1 }]);
      });

      it('o PIN falado não assina, e quem ligou o PIN falado não lê que pode', async () => {
        const c = await comLink();
        const [espera] = await propostas.pinsEsperando(c.tenantId, c.presidente.colaboradorId);
        expect(espera).toMatchObject({ soNaPagina: true, frase: true });
        expect(await propostas.autorizarPelaVoz(c.tenantId, c.presidente.colaboradorId, c.fone, PIN, espera)).toEqual({ r: 'sem_proposta' });
        expect(await vivas(c)).toEqual([]);
      });

      it('recusada, nada vale, e a proposta de outro procedimento não serve de assinatura', async () => {
        const c = await comLink();
        await propostas.naoAutorizarPeloLink(c.codigo);
        expect(await desfecho(c)).toMatchObject({ situacao: 'recusada' });
        await propostas.autorizarPeloLink(c.codigo, PIN);
        expect(await vivas(c)).toEqual([]);
        // Chamada por fora, sem a proposta confirmada pela pessoa: nada.
        const pelo = b.peca(AutorizacoesPeloMisterService);
        const { id, parametros } = await desfecho(c);
        for (const proposta of [id, randomUUID()])
          expect(await pelo.executar({ id: proposta, tenantId: c.tenantId, parametros, autorizadaPor: c.presidente.colaboradorId })).toMatchObject({ feita: false, texto: expect.stringContaining('Nada foi assinado') });
        expect(await vivas(c)).toEqual([]);
      });
    });

    it('com a chave desligada, nenhum botão é daqui', async () => {
      const c = await casaPronta();
      const antes = process.env.MISTER_AUTORIZACOES;
      delete process.env.MISTER_AUTORIZACOES;
      try {
        expect(await toques.tocou(`aut:lista:${c.tenantId}`, c.quem)).toBe(false);
        await toques.depoisDoResumo({} as any, c.fone, hoje);
        expect(saiu()).toEqual([]);
      } finally {
        process.env.MISTER_AUTORIZACOES = antes;
      }
    });

    /** Um uso já feito, da autorização que vale para isto. */
    async function usoFeito(c: CasaDeTeste, tipo: string, dados: unknown, oQue: string, loja = c.lojas[0].id): Promise<string> {
      const [a] = await b.q('select id::text as id, raiz_id::text as raiz from mister_autorizacao where tenant_id = $1 and tipo = $2 and fim is null and $3 = any(lojas) limit 1', [c.tenantId, tipo, loja]);
      const u = await b.inserir('mister_autorizacao_uso', {
        tenant_id: c.tenantId, autorizacao_id: a.id, raiz_id: a.raiz, tipo, unidade_id: loja, fato: `${tipo}:${randomUUID()}`, fato_em: new Date(), dia: hoje, o_que: oQue, dados: JSON.stringify(dados), situacao: 'feito', fechado_em: new Date(),
      });
      return u.id;
    }
  });
}
