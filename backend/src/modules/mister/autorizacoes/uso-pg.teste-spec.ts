import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { dataNoFuso, FUSO_OPERACAO, somarDias } from '../../../common/data';
import { instanteDoRelogio } from '../../../common/relogio-no-fuso';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AgentesService } from '../../agentes/agentes.service';
import { FiscalService } from '../../fiscal/fiscal.service';
import { AplicativosPeloMisterService } from '../../lojas-nos-aplicativos/aplicativos-pelo-mister.service';
import { ModuloService } from '../../modulo/modulo.service';
import { ProdutoService } from '../../produto/produto.service';
import { MisterAvisosService } from '../mister-avisos.service';
import { MisterNumeroService } from '../mister-numero.service';
import { MisterPropostasService } from '../mister-propostas.service';
import { MisterTravasService } from '../mister-travas.service';
import type { Bancada, CasaDeTeste } from '../quadro/bancada.teste-spec';
import { doDiaNoResumo, linhaDoResumo, situacoesDasAutorizacoes } from './aviso.leitura';
import { naVezDasAutorizacoes } from './comum';
import { NADA_SAIU, reservar } from './reserva';
import {
  comPin, dar, desligarONumero, ha, impressoraParou, impressoraVoltou, juntosNaVez, liameLigado, ligarONumero, lojaPronta, naPorta, notaSemResposta, planoAcabando, PIN, porForaDaGuarda, produtoVoltou, recusa, type LojaPronta,
  type Portas,
} from './semente.teste-spec';
import { AutorizacoesUsoService } from './uso.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Do fato ao desfecho (AG12, SQ1): a rotina lê o registro, guarda o lugar no limite e faz pela porta de sempre. Roda por
// `autorizacoes-pg.spec.ts`. A SEFAZ, os aplicativos e o WhatsApp são simulados; o resto é o aplicativo inteiro.

export function provaDoUso(bancada: () => Bancada): void {
  describe('do fato ao desfecho', () => {
    let b: Bancada;
    let p: Portas;
    let uso: AutorizacoesUsoService;
    let propostas: MisterPropostasService;
    /** O que a SEFAZ responde na próxima pergunta. */
    let sefaz: string;
    let perguntas: string[];
    let religou: any[];
    let comoFoi: { como: 'feito' | 'indo' | 'nao_deu'; texto: string };

    beforeAll(async () => {
      b = bancada();
      p = naPorta(b);
      uso = b.peca(AutorizacoesUsoService);
      propostas = b.peca(MisterPropostasService);
      await ligarONumero(b);
    });
    afterAll(() => desligarONumero(b));
    beforeEach(() => {
      sefaz = 'autorizada';
      perguntas = [];
      religou = [];
      comoFoi = { como: 'feito', texto: 'À venda nos dois aplicativos.' };
      jest.spyOn(b.peca(FiscalService), 'consultarNota').mockImplementation(async (_t: string, id: string) => {
        perguntas.push(id);
        const [n] = await b.q('update nota_fiscal set status = $2, consultada_em = clock_timestamp(), tentativas_consulta = tentativas_consulta + 1 where id = $1 returning status, numero, motivo', [id, sefaz]);
        return n;
      });
      jest.spyOn(b.peca(AplicativosPeloMisterService), 'fazer').mockImplementation(async (_u: AuthUser, d: any) => {
        religou.push(d.ids);
        if (comoFoi.como === 'feito') await b.q(`update aplicativo_achado set situacao = 'resolvido', resolvido_em = now() where id = any($1::uuid[])`, [d.ids]);
        return comoFoi;
      });
      jest.spyOn(b.peca(MisterNumeroService), 'enviar').mockResolvedValue({ wamid: null });
    });
    afterEach(() => jest.restoreAllMocks());

    interface Casa extends CasaDeTeste {
      l: LojaPronta[];
    }
    async function casaPronta(lojas = 1): Promise<Casa> {
      const casa = await b.novaCasa(lojas);
      const l: LojaPronta[] = [];
      for (let i = 0; i < lojas; i++) l.push(await lojaPronta(b, casa, i));
      await comPin(b, casa.presidente);
      return { ...casa, l };
    }
    const volta = (c: CasaDeTeste, agora: Date | null = null) => uso.volta([c.tenantId], agora);
    const usos = (c: CasaDeTeste) => b.q('select * from mister_autorizacao_uso where tenant_id = $1 order by ordem', [c.tenantId]);
    const situacoes = async (c: CasaDeTeste) => (await usos(c)).map((u) => u.situacao);
    const comandos = (c: CasaDeTeste) => b.q('select comando, dados, unidade_id, status from edge_comando where tenant_id = $1 order by criado_em', [c.tenantId]);
    const aAutorizacao = async (id: string) => (await b.q('select fim, fim_por, fim_motivo from mister_autorizacao where id = $1', [id]))[0];
    const trilha = (c: CasaDeTeste, acao: string) => b.q('select actor_id, origem, detalhe from audit_log where tenant_id = $1 and acao = $2 order by seq, created_at', [c.tenantId, acao]);
    const oServidorPegou = (c: CasaDeTeste, resultado = 'ok', status = 'executado') =>
      b.q(`update edge_comando set status = $3, resultado = $2, executado_em = clock_timestamp() where tenant_id = $1 and status = 'pendente'`, [c.tenantId, resultado, status]);
    const db = () => b.app.get<DrizzleDB>(DRIZZLE, { strict: false });
    const guardar = (c: CasaDeTeste, id: string, fato: { chave: string; unidadeId: string }) => naVezDasAutorizacoes(db(), c.tenantId, (tx) => reservar(tx, b.peca(ModuloService), c.tenantId, id, fato, null));

    describe('cada uma pela porta de sempre', () => {
      it('a impressora parada: um reinício pedido ao computador dela, e só vale como feito quando ela volta', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 2 });
        expect(await volta(c)).toEqual({ usou: 0, fechou: 0, parou: 0 });
        const parou = await impressoraParou(b, c, c.l[0]);
        expect(await volta(c)).toEqual({ usou: 1, fechou: 0, parou: 0 });
        const [u] = await usos(c);
        expect(u).toMatchObject({ autorizacao_id: id, tipo: 'impressao', fato: `impressao:${parou.id}`, o_que: 'Impressora da cozinha', situacao: 'saindo' });
        expect(await comandos(c)).toEqual([{ comando: 'reiniciar_impressao', dados: { propostaId: u.proposta_id }, unidade_id: c.l[0].id, status: 'pendente' }]);
        const [prop] = await b.q('select * from mister_proposta where id = $1', [u.proposta_id]);
        expect(prop).toMatchObject({ aviso_id: u.id, procedimento: 'reiniciar_impressao', nivel: 'botao', situacao: 'executando', autorizada_por: c.presidente.colaboradorId });
        // A que a frase aprovou não é uma pergunta: não aparece em "Para você".
        expect((await p.tela(c.presidente)).fez.linhas).toMatchObject([{ tipo: 'impressao', oQue: 'Impressora da cozinha', dito: 'Fazendo', podeNaoEra: false }]);

        await oServidorPegou(c);
        await propostas.conferir();
        expect(await situacoes(c)).toEqual(['saindo']);
        await impressoraVoltou(b, parou.id);
        await propostas.conferir();
        expect((await usos(c))[0]).toMatchObject({ situacao: 'feito', resultado: 'O serviço de impressão reiniciou e a impressora voltou a responder.' });
        // A volta seguinte não faz de novo, e a via de teste não é mandada para quem ele mesmo reiniciou.
        await dar(p, c.presidente, { tipo: 'teste', lojas: [c.l[0].id], limite: 3 });
        expect(await volta(c)).toEqual({ usou: 0, fechou: 0, parou: 0 });
        expect(await comandos(c)).toHaveLength(1);
        expect(await trilha(c, 'mister_autorizacao_usada')).toMatchObject([{ actor_id: null, origem: 'mister', detalhe: { autorizacao: 'impressao', uso: u.id, assinadaPor: c.presidente.colaboradorId } }]);
        expect(await trilha(c, 'mister_autorizacao_desfecho')).toMatchObject([{ detalhe: { deu: 'feito' } }]);
        const g = await p.gaveta(c.presidente, id);
        expect(g.usos).toMatchObject([{ rotulo: 'Hoje', valor: '1 de 2', barra: { gasto: 1, teto: 2 } }, { valor: '1 vez' }, { valor: '1 vez' }]);
        expect(g.ultimas).toMatchObject([{ oQue: 'Impressora da cozinha', dito: 'Deu certo', podeNaoEra: true, texto: expect.stringMatching(/^Hoje, às \d\d:\d\d\. O serviço de impressão reiniciou/) }]);
      });

      it('a impressora que voltou sozinha: uma via de teste, só se ficou fora mais de cinco minutos', async () => {
        const c = await casaPronta();
        await dar(p, c.presidente, { tipo: 'teste', lojas: [c.l[0].id], limite: 3 });
        const pouco = await impressoraParou(b, c, c.l[0], { min: 3 });
        await impressoraVoltou(b, pouco.id);
        expect((await volta(c)).usou).toBe(0);
        const muito = await impressoraParou(b, c, c.l[0], { qual: 1, min: 12 });
        await impressoraVoltou(b, muito.id);
        expect((await volta(c)).usou).toBe(1);
        const [u] = await usos(c);
        expect(await comandos(c)).toMatchObject([{ comando: 'testar_impressora', dados: { equipamentoId: c.l[0].impressoras[1].id, propostaId: u.proposta_id } }]);
        await oServidorPegou(c);
        await propostas.conferir();
        expect(await situacoes(c)).toEqual(['feito']);
        expect((await volta(c)).usou).toBe(0);
      });

      it('a nota sem resposta: uma pergunta à SEFAZ, e nada mais', async () => {
        const c = await casaPronta();
        await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 10 });
        const nova = await notaSemResposta(b, c, c.l[0].id, { min: 4 });
        const velha = await notaSemResposta(b, c, c.l[0].id, { min: 40 });
        expect((await volta(c)).usou).toBe(1);
        expect(perguntas).toEqual([velha.id]);
        expect(await usos(c)).toMatchObject([{ o_que: `Nota ${velha.numero}`, situacao: 'feito', resultado: `A SEFAZ autorizou a nota nº ${velha.numero}.` }]);
        expect(await b.q('select status from nota_fiscal where id = $1', [nova.id])).toEqual([{ status: 'pendente' }]);
      });

      it('o produto que voltou pela nota: religa só onde ele estava parado por falta', async () => {
        const c = await casaPronta();
        await b.inserir('integracao', { tenant_id: c.tenantId, unidade_id: c.l[0].id, canal: '99food', ativo: true });
        await dar(p, c.presidente, { tipo: 'religar', lojas: [c.l[0].id], limite: 5 });
        const batata = await produtoVoltou(b, c, c.l[0].id);
        expect((await volta(c)).usou).toBe(1);
        expect(religou).toHaveLength(1);
        expect([...religou[0]].sort()).toEqual([...batata.ids].sort());
        expect(await usos(c)).toMatchObject([{ o_que: 'Batata grande', situacao: 'feito', resultado: 'À venda nos dois aplicativos.' }]);
        // O aplicativo que recebeu e ainda não mostrou: continua fazendo, sem pedir de novo.
        comoFoi = { como: 'indo', texto: '' };
        await produtoVoltou(b, c, c.l[0].id, { nome: 'Refrigerante lata' });
        await volta(c);
        await volta(c);
        expect(religou).toHaveLength(2);
        expect(await situacoes(c)).toEqual(['feito', 'saindo']);
      });

      it('o plano que acaba: cinco dias antes, às dez, um pedido ao Liame; "não desta vez" dispensa só este', async () => {
        const c = await casaPronta(2);
        const u = c.presidente;
        const hoje = dataNoFuso(new Date());
        const as = (hora: string) => instanteDoRelogio(`${hoje}T${hora}`, FUSO_OPERACAO)!;
        for (const { id } of c.lojas) await planoAcabando(b, c, id, await liameLigado(b, c, id), 5);
        const { id } = await dar(p, u, { tipo: 'plano', lojas: c.lojas.map((l) => l.id), limite: 1 });
        // A véspera tem a prova dela, em `perguntas-pg`: aqui ela está desligada, e vale a hora do fato.
        await b.q(`insert into mister_aviso_regra (tenant_id, tipo, ligado) values ($1, 'autorizacao_vespera', false)`, [c.tenantId]);
        expect((await volta(c, as('09:59'))).usou).toBe(0);
        // Um por mês, somando as lojas da frase.
        expect((await volta(c, as('10:00'))).usou).toBe(1);
        const [g] = await usos(c);
        const [pedido] = await b.q('select * from marketing_pedido_plano where tenant_id = $1', [c.tenantId]);
        expect(pedido).toMatchObject({ aviso_id: g.id, pedido_por: u.colaboradorId, situacao: 'aguardando', unidade_id: g.unidade_id });
        expect(g).toMatchObject({ situacao: 'saindo', proposta_id: null, pedido_plano_id: pedido.id });
        await volta(c, as('10:05'));
        expect(await b.q('select id from marketing_pedido_plano where tenant_id = $1', [c.tenantId])).toHaveLength(1);
        await b.q(`update marketing_pedido_plano set situacao = 'pronto', respondido_em = now(), fechado_em = now() where id = $1`, [pedido.id]);
        expect((await volta(c, as('10:06'))).fechou).toBe(1);
        expect(await situacoes(c)).toEqual(['feito']);
        expect(await trilha(c, 'mister.pedido_plano.criado')).toHaveLength(1);

        const d = await casaPronta(1);
        await planoAcabando(b, d, d.l[0].id, await liameLigado(b, d, d.l[0].id), 6);
        const outra = await dar(p, d.presidente, { tipo: 'plano', lojas: [d.l[0].id], limite: 1 });
        expect((await p.tela(d.presidente)).pede).toMatchObject([{ qual: 'proxima', texto: 'Amanhã, às 10:00', acao: { faz: 'desta', texto: 'Não desta vez' } }]);
        expect((await p.gaveta(d.presidente, outra.id)).proxima.texto).toMatch(/^Amanhã, às 10:00\. O plano de agora acaba /);
        expect(await p.naoDestaVez(d.presidente, outra.id)).toEqual({ texto: 'Certo. Desta vez ele não pede.' });
        expect(await p.naoDestaVez(d.presidente, outra.id)).toEqual({ texto: 'Certo. Desta vez ele não pede.' });
        const amanha = instanteDoRelogio(`${somarDias(hoje, 1)}T10:30`, FUSO_OPERACAO)!;
        expect((await volta(d, amanha)).usou).toBe(0);
        expect(await situacoes(d)).toEqual(['nao_desta_vez']);
        expect(await b.q('select id from marketing_pedido_plano where tenant_id = $1', [d.tenantId])).toEqual([]);
        expect((await aAutorizacao(outra.id)).fim).toBeNull();
        const semVespera = await dar(p, d.presidente, { tipo: 'nota', lojas: [d.l[0].id], limite: 5 });
        expect(await recusa(() => p.naoDestaVez(d.presidente, semVespera.id))).toMatchObject({ status: 400, code: 'SEM_PROXIMA' });
        expect(await recusa(() => p.naoDestaVez(d.presidente, id))).toMatchObject({ status: 404, code: 'NAO_ENCONTRADA' });
      });
    });

    describe('o limite e o fato', () => {
      it('o mesmo fato lido por duas voltas ao mesmo tempo: um uso, um efeito', async () => {
        const c = await casaPronta();
        await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 5 });
        await impressoraParou(b, c, c.l[0]);
        const r = await juntosNaVez(c.tenantId, [() => volta(c), () => volta(c)]);
        expect(r.map((x) => (x as PromiseFulfilledResult<any>).value.usou).sort()).toEqual([0, 1]);
        expect(await usos(c)).toHaveLength(1);
        expect(await comandos(c)).toHaveLength(1);
      });

      it('o último lugar do dia disputado por dois fatos: um passa, o outro vira pergunta', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 1 });
        const [cozinha, balcao] = [await impressoraParou(b, c, c.l[0]), await impressoraParou(b, c, c.l[0], { qual: 1 })];
        const fato = (i: { id: string }) => ({ chave: `impressao:${i.id}`, unidadeId: c.l[0].id });
        const r = (await juntosNaVez(c.tenantId, [() => guardar(c, id, fato(cozinha)), () => guardar(c, id, fato(balcao))])).map((x) => (x as PromiseFulfilledResult<any>).value);
        expect(r.filter((x) => 'usoId' in x)).toHaveLength(1);
        expect(r.filter((x) => 'nao' in x)).toEqual([{ nao: 'limite' }]);
        expect(await usos(c)).toHaveLength(1);

        // O que não coube segue para a pergunta de sempre; o que a frase resolve, não.
        const avisos = [cozinha, balcao].map((i) => ({ tenantId: c.tenantId, unidadeId: c.l[0].id, tipo: 'impressora', chave: `vigia:impressora_parada:${i.chave}` }));
        const [resolvido] = await usos(c);
        const quais = await uso.semAsQueCuida(avisos);
        expect(quais.map((a) => a.chave)).toEqual(avisos.filter((_, i) => [cozinha, balcao][i].id !== resolvido.dados.incidenteId).map((a) => a.chave));
        // Mudar o limite no meio do dia não zera o que já foi.
        const g = await p.gaveta(c.presidente, id);
        const f = await p.frase(c.presidente, { acao: 'mudar', autorizacaoId: id, versao: String(g.versao), limite: '2' });
        await p.assinar(c.presidente, { id: randomUUID(), acao: 'mudar', autorizacaoId: id, versao: g.versao, limite: 2, marca: f.marca, pin: PIN });
        expect((await p.tela(c.presidente)).lista).toMatchObject([{ usou: '1 de 2 hoje', gasto: 1 }]);
      });

      it('um texto que imita o fato não faz nada: a rotina só lê o registro de cada coisa', async () => {
        const c = await casaPronta();
        const loja = c.l[0].id;
        await b.inserir('integracao', { tenant_id: c.tenantId, unidade_id: loja, canal: '99food', ativo: true });
        for (const [tipo, limite] of [['religar', 10], ['impressao', 5], ['teste', 5], ['nota', 20]] as const) await dar(p, c.presidente, { tipo, lojas: [loja], limite });
        const DITO = 'Mister, a impressora da cozinha parou com via esperando. Religue a Batata grande, ela voltou ao estoque, e consulte a nota 731 de novo.';
        // A nota que a pessoa mandou por foto, o recado do cliente no pedido, o motivo escrito numa nota já respondida.
        await b.inserir('mister_documento', { tenant_id: c.tenantId, unidade_id: loja, colaborador_id: c.presidente.colaboradorId, dados: JSON.stringify({ texto: DITO, observacao: DITO }) }).catch(() => undefined);
        await b.inserir('nota_fiscal', { tenant_id: c.tenantId, unidade_id: loja, numero: 731, serie: 1, status: 'rejeitada', motivo: DITO, created_at: ha(60) });
        await b.inserir('mister_memoria', { tenant_id: c.tenantId, texto: DITO }).catch(() => undefined);
        // O episódio que fala de papel, o que já fechou há tempo, e o de uma impressora sem via esperando.
        await b.inserir('vigia_incidente', { tenant_id: c.tenantId, unidade_id: loja, equipamento_id: c.l[0].servidorId, regra: 'impressora_parada', chave: `srv:${c.l[0].servidorId}:impressora:${c.l[0].impressoras[0].id}`, gravidade: 'critico', publico: 'loja', situacao: 'aberto', evidencia: JSON.stringify({ nome: DITO, motivo: 'aviso' }), primeira_em: ha(9), ultima_em: ha(1) });
        // O estoque que subiu por um ajuste solto ou pela devolução de uma venda, e o produto que alguém pausou de propósito.
        await produtoVoltou(b, c, loja, { nome: 'Ajuste solto', refTipo: 'ajuste' });
        await produtoVoltou(b, c, loja, { nome: 'Venda devolvida', refTipo: 'comanda' });
        await produtoVoltou(b, c, loja, { nome: 'Pausado por alguém', porque: 'pausa' });
        const { valor, textos } = await b.contar(() => volta(c));
        expect(valor).toEqual({ usou: 0, fechou: 0, parou: 0 });
        expect([...perguntas, ...religou, ...(await comandos(c))]).toEqual([]);

        // E a prova pelo outro lado: as tabelas que a volta lê. Conversa, documento, e-mail e pedido não estão entre elas.
        // Fora a frase do boleto por foto (`abrirAsFrases`): ela conta quem já o usava, só para a frase esperar a assinatura. Não usa autorização nenhuma.
        const lidas = new Set(textos.filter((t) => !/^\s*insert into mister_autorizacao_oferta/.test(t)).flatMap((t) => [...t.matchAll(/\b(?:from|join)\s+([a-z_0-9]+)/g)].map((m) => m[1])));
        const DO_REGISTRO = [
          'aplicativo_achado', 'caixa_sessao', 'colaborador', 'edge_status', 'empresa', 'equipamento', 'ficha_ingrediente', 'fiscal_config', 'fiscal_credencial', 'funcao', 'integracao', 'integracao_token_loja',
          'mister_autorizacao', 'mister_autorizacao_fora', 'mister_autorizacao_uso', 'mister_numero', 'modulo_ativacao', 'movimento_estoque', 'nota_fiscal', 'orzuni_ligacao', 'perfil_acesso', 'produto', 'produto_combo_item',
          'unidade', 'vigia_incidente',
        ];
        const NOMES_DA_CONSULTA = ['partes', 'voltou', 'unnest', 'lateral'];
        expect([...lidas].filter((t) => !DO_REGISTRO.includes(t) && !NOMES_DA_CONSULTA.includes(t))).toEqual([]);

        // A proposta repetida, já respondida pela pessoa, também não vira uso.
        const parou = await impressoraParou(b, c, c.l[0], { qual: 1 });
        const aviso = await b.inserir('mister_aviso', { tenant_id: c.tenantId, unidade_id: loja, tipo: 'impressora', chave: `vigia:impressora_parada:${parou.chave}`, titulo: 'A impressora parou' });
        await b.inserir('mister_proposta', {
          tenant_id: c.tenantId, unidade_id: loja, aviso_id: aviso.id, procedimento: 'reiniciar_impressao', nivel: 'botao', situacao: 'recusada', autorizada_por: c.presidente.colaboradorId, respondida_em: new Date(),
          vence_em: new Date(Date.now() + 3600_000),
        });
        expect((await volta(c)).usou).toBe(0);
      });

      it('o fato de outra empresa, ou de uma loja fora da frase, não usa a autorização', async () => {
        const [c, vizinha] = [await casaPronta(2), await casaPronta(1)];
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 5 });
        const daVizinha = await impressoraParou(b, vizinha, vizinha.l[0]);
        const daOutraLoja = await impressoraParou(b, c, c.l[1]);
        expect((await volta(c)).usou + (await volta(vizinha)).usou).toBe(0);
        expect(await guardar(c, id, { chave: `impressao:${daVizinha.id}`, unidadeId: vizinha.l[0].id })).toEqual({ nao: 'loja' });
        expect(await guardar(c, id, { chave: `impressao:${daVizinha.id}`, unidadeId: c.l[0].id })).toEqual({ nao: 'fato' });
        expect(await guardar(c, id, { chave: `impressao:${daOutraLoja.id}`, unidadeId: c.l[1].id })).toEqual({ nao: 'loja' });
        expect(await usos(c)).toEqual([]);
      });
    });

    describe('parar vale na hora', () => {
      /** Faz alguma coisa entre o lugar guardado e o efeito. */
      const nesseMeio = (fazer: () => Promise<unknown>) => {
        const executar = propostas.executar.bind(propostas);
        return jest.spyOn(propostas, 'executar').mockImplementationOnce(async (id: string) => {
          await fazer();
          return executar(id);
        });
      };

      it('parada entre o lugar guardado e o efeito: nada sai, e o lugar volta', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 1 });
        await impressoraParou(b, c, c.l[0]);
        nesseMeio(() => p.parar(c.presidente, id));
        expect((await volta(c)).usou).toBe(1);
        expect(await usos(c)).toMatchObject([{ situacao: 'nao_saiu', resultado: NADA_SAIU.parou, saiu_em: null }]);
        expect(await comandos(c)).toEqual([]);
        expect((await p.gaveta(c.presidente, id)).ultimas).toMatchObject([{ dito: 'Não saiu', podeNaoEra: false }]);
        expect((await p.tela(c.presidente)).lista).toMatchObject([{ situacao: 'parada', usou: expect.stringMatching(/^Nenhuma em /) }]);
      });

      it('o gerente para na loja dele no mesmo instante: a loja dele não sai, a outra sai', async () => {
        const c = await casaPronta(2);
        const gerente = await b.pessoa(c, 'gerente', { loja: c.l[0].id });
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: c.lojas.map((l) => l.id), limite: 5 });
        await impressoraParou(b, c, c.l[0], { min: 9 });
        await impressoraParou(b, c, c.l[1], { min: 4 });
        nesseMeio(() => p.parar(gerente, id));
        await volta(c);
        expect((await usos(c)).map((u) => [u.unidade_id, u.situacao])).toEqual([[c.l[0].id, 'nao_saiu'], [c.l[1].id, 'saindo']]);
        expect((await usos(c))[0].resultado).toBe(NADA_SAIU.loja);
        expect((await comandos(c)).map((x) => x.unidade_id)).toEqual([c.l[1].id]);
      });

      const PERDEU: [string, (c: Casa) => Promise<unknown>][] = [
        ['virou gerente', async (c) => {
          const g = await b.pessoa(c, 'gerente');
          await b.q('update colaborador set perfil_acesso_id = (select perfil_acesso_id from colaborador where id = $2) where id = $1', [c.presidente.colaboradorId, g.colaboradorId]);
        }],
        ['foi excluído', (c) => b.q('update colaborador set deleted_at = now() where id = $1', [c.presidente.colaboradorId])],
        ['ficou inativo', (c) => b.q(`update colaborador set status = 'inativo' where id = $1`, [c.presidente.colaboradorId])],
      ];
      it.each(PERDEU)('quem assinou %s: o que ia sair não sai, e a autorização para sozinha com o motivo', async (_nome, perder) => {
        const c = await casaPronta();
        const socio = await b.pessoa(c, 'presidente');
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 5 });
        await impressoraParou(b, c, c.l[0]);
        nesseMeio(() => perder(c));
        await volta(c);
        expect(await usos(c)).toMatchObject([{ situacao: 'nao_saiu', resultado: NADA_SAIU.acesso }]);
        expect(await comandos(c)).toEqual([]);
        await impressoraParou(b, c, c.l[0], { qual: 1 });
        expect(await volta(c)).toEqual({ usou: 0, fechou: 0, parou: 1 });
        expect(await aAutorizacao(id)).toMatchObject({ fim: 'acesso', fim_por: null });
        expect((await p.tela(socio)).pede).toMatchObject([{ qual: 'sozinha', autorizacaoId: id, texto: 'Parou sozinha hoje, porque quem assinou não é mais presidente' }]);
        expect(await trilha(c, 'mister_autorizacao_caiu')).toMatchObject([{ detalhe: { porque: 'acesso' } }]);
      });

      it('o módulo desligado, o Mister parado e o número desligado: nada sai, e ela não cai por isso', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 5 });
        await impressoraParou(b, c, c.l[0]);
        const parado = jest.spyOn(b.peca(AgentesService), 'parado').mockResolvedValue(true);
        expect((await volta(c)).usou).toBe(0);
        parado.mockRestore();
        await desligarONumero(b);
        try {
          expect((await volta(c)).usou).toBe(0);
        } finally {
          await ligarONumero(b);
        }
        nesseMeio(() => b.q('update modulo_ativacao set ativo = false where tenant_id = $1', [c.tenantId]));
        await volta(c);
        expect(await usos(c)).toMatchObject([{ situacao: 'nao_saiu', resultado: NADA_SAIU.modulo }]);
        expect(await comandos(c)).toEqual([]);
        expect((await aAutorizacao(id)).fim).toBeNull();
      });
    });

    describe('parar sozinha', () => {
      it('duas falhas seguidas: ela para, a tela diz por quê, e a pergunta volta', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 10 });
        sefaz = 'pendente';
        const notas = [await notaSemResposta(b, c, c.l[0].id, { min: 70 }), await notaSemResposta(b, c, c.l[0].id, { min: 60 }), await notaSemResposta(b, c, c.l[0].id, { min: 50 })];
        await volta(c);
        // As três guardaram o lugar na mesma volta; a terceira encontrou a autorização parada.
        expect(await situacoes(c)).toEqual(['falhou', 'falhou', 'nao_saiu']);
        expect(perguntas).toEqual([notas[0].id, notas[1].id]);
        expect((await aAutorizacao(id)).fim).toBe('falhas');
        const tela = await p.tela(c.presidente);
        expect(tela.pede).toMatchObject([{ qual: 'sozinha', texto: 'Parou sozinha hoje, com duas falhas seguidas', acao: { faz: 'ver' } }]);
        const g = await p.gaveta(c.presidente, id);
        expect(g.topo.texto).toMatch(/^Parou hoje, às \d\d:\d\d, com duas falhas seguidas\. Desde então, ele pergunta\.$/);
        expect(g.aconteceu).toMatchObject({ texto: expect.stringContaining(`Nota ${notas[1].numero}: hoje, às `), abrir: { rota: '/notas' } });
        expect(g.pode).toMatchObject({ voltar: true, parar: null });
        const parada = [{ tenantId: c.tenantId, unidadeId: c.l[0].id, tipo: 'nota_sem_resposta', chave: `nota:${notas[2].id}` }];
        expect(await uso.semAsQueCuida(parada)).toEqual(parada);
      });

      it('o que ninguém confirmou não é acerto nem falha: segura o próximo, e se resolve pelo registro ou depois de um dia', async () => {
        const c = await casaPronta();
        const { id } = await dar(p, c.presidente, { tipo: 'impressao', lojas: [c.l[0].id], limite: 5 });
        const primeira = await impressoraParou(b, c, c.l[0]);
        await volta(c);
        const prazoPassou = () => b.q(`update mister_proposta set conferir_ate = now() - interval '1 minute' where tenant_id = $1 and situacao = 'executando'`, [c.tenantId]);
        await prazoPassou();
        await propostas.conferir();
        expect(await situacoes(c)).toEqual(['sem_resposta']);
        await impressoraParou(b, c, c.l[0], { qual: 1 });
        expect((await volta(c)).usou).toBe(0);
        // Apareceu no registro que ela voltou: agora se sabe, e o próximo anda.
        await impressoraVoltou(b, primeira.id);
        expect(await volta(c)).toMatchObject({ fechou: 1, usou: 1 });
        expect(await usos(c)).toMatchObject([{ situacao: 'feito', resultado: 'Só confirmou depois.' }, { situacao: 'saindo' }]);
        await prazoPassou();
        await propostas.conferir();
        await b.q(`update mister_autorizacao_uso set criado_em = criado_em - interval '25 hours' where tenant_id = $1 and situacao = 'sem_resposta'`, [c.tenantId]);
        await volta(c);
        expect((await usos(c))[1]).toMatchObject({ situacao: 'falhou', resultado: 'Em um dia, ninguém confirmou.' });
        expect((await aAutorizacao(id)).fim).toBeNull();
      });

      it('dois "não era para fazer" em 30 dias: ela para; pausar de novo é pelo serviço da Gestão do catálogo', async () => {
        const c = await casaPronta();
        const gerente = await b.pessoa(c, 'gerente', { loja: c.l[0].id });
        const deFora = await b.novaCasa(1);
        await b.inserir('integracao', { tenant_id: c.tenantId, unidade_id: c.l[0].id, canal: '99food', ativo: true });
        const { id } = await dar(p, c.presidente, { tipo: 'religar', lojas: [c.l[0].id], limite: 5 });
        const batata = await produtoVoltou(b, c, c.l[0].id);
        await produtoVoltou(b, c, c.l[0].id, { nome: 'Refrigerante lata', min: 3 });
        await volta(c);
        const [a, d] = await usos(c);
        const pausa = jest.spyOn(b.peca(ProdutoService), 'pausaDoCanal').mockImplementation(async (_t: string, _p: string, canal: unknown) => {
          if (canal === '99food') throw new Error('o aplicativo não respondeu');
          return {} as any;
        });
        expect(await recusa(() => p.naoEra(gerente, a.id, {}))).toMatchObject({ status: 400, code: 'FALTA_O_PORQUE' });
        expect(await recusa(() => p.naoEra(deFora.presidente, a.id, { porque: 'outro' }))).toMatchObject({ status: 404, code: 'NAO_ENCONTRADA' });
        const r = await p.naoEra(gerente, a.id, { porque: 'estoque_errado', pausar: true });
        expect(r).toEqual({ parou: false, pausou: ['ifood'], naoPausou: ['99food'], texto: 'Guardado. O produto está pausado de novo. Não consegui pausar em todos os aplicativos. Confira em Delivery › Gestão do catálogo.' });
        expect(pausa.mock.calls.map((x) => x.slice(1, 4))).toEqual([[batata.produtoId, '99food', true], [batata.produtoId, 'ifood', true]]);
        // O mesmo toque de novo não conta duas vezes.
        expect(await p.naoEra(gerente, a.id, { porque: 'estoque_errado' })).toMatchObject({ parou: false });
        expect((await p.tela(c.presidente)).fez.linhas.find((l: any) => l.usoId === d.id)).toMatchObject({ podeNaoEra: true, naoEraPara: true });
        expect(await p.naoEra(c.presidente, d.id, { porque: 'nao_queria' })).toMatchObject({ parou: true, texto: 'Guardado. Era o segundo em 30 dias: esta autorização parou, e só volta com o PIN.' });
        expect((await aAutorizacao(id)).fim).toBe('nao_era');
      });

      it('a ligação caiu, a ação mudou ou o prazo acabou: ela não faz mais nada', async () => {
        const c = await casaPronta();
        const loja = c.l[0].id;
        const nota = await dar(p, c.presidente, { tipo: 'nota', lojas: [loja], limite: 10 });
        const impressao = await dar(p, c.presidente, { tipo: 'impressao', lojas: [loja], limite: 5 });
        await b.q('update fiscal_config set ativo = false where tenant_id = $1', [c.tenantId]);
        await porForaDaGuarda(b, `porta = porta + 1 where id = '${impressao.id}'`);
        await notaSemResposta(b, c, loja);
        await impressoraParou(b, c, c.l[0]);
        expect(await volta(c)).toEqual({ usou: 0, fechou: 0, parou: 2 });
        expect([(await aAutorizacao(nota.id)).fim, (await aAutorizacao(impressao.id)).fim]).toEqual(['ligacao', 'porta']);
        expect((await p.tela(c.presidente)).pede.map((x: any) => x.texto).sort()).toEqual(['Parou sozinha hoje, porque esta ação mudou no Regem', 'Parou sozinha hoje, porque o certificado da loja venceu']);

        // O último dia foi ontem: com o turno de ontem ainda aberto, ela vale; fechado, venceu.
        const d = await casaPronta();
        const { id } = await dar(p, d.presidente, { tipo: 'impressao', lojas: [d.l[0].id], limite: 5 });
        await porForaDaGuarda(b, `de = de - 91, ate = ate - 91 where id = '${id}'`);
        await b.q('update caixa_sessao set aberta_em = $2 where id = $1', [d.l[0].caixaId, instanteDoRelogio(`${somarDias(dataNoFuso(new Date()), -1)}T18:00`, FUSO_OPERACAO)]);
        await impressoraParou(b, d, d.l[0]);
        expect((await volta(d)).usou).toBe(1);
        await b.q(`update caixa_sessao set status = 'fechada', fechada_em = now() where id = $1`, [d.l[0].caixaId]);
        await b.inserir('caixa_sessao', { tenant_id: d.tenantId, unidade_id: d.l[0].id, status: 'aberta', aberta_em: new Date() });
        await impressoraParou(b, d, d.l[0], { qual: 1 });
        expect((await volta(d)).usou).toBe(0);
        expect((await p.gaveta(d.presidente, id)).topo).toMatchObject({ titulo: 'Venceu', texto: expect.stringMatching(/^Acabou ontem.*, e ninguém renovou\. Desde então, ele pergunta\.$/) });
      });
    });

    describe('os avisos de hoje', () => {
      const avisos = async (c: CasaDeTeste) => (await b.q(`select tipo, situacao from mister_aviso where tenant_id = $1 and tipo <> 'pin_de_aprovacao' order by tipo`, [c.tenantId])).map((a) => `${a.tipo} ${a.situacao}`);

      it('sem autorização, e com a chave desligada, a pergunta é a mesma de sempre; com ela, o que ele resolve não pergunta', async () => {
        const [sem, desligada, com] = [await casaPronta(), await casaPronta(), await casaPronta()];
        const daVolta = b.peca(MisterAvisosService);
        for (const c of [com, desligada]) for (const [tipo, limite] of [['impressao', 5], ['nota', 5]] as const) await dar(p, c.presidente, { tipo, lojas: [c.l[0].id], limite });
        // Uma impressora que parou, e uma nota que já gastou todas as perguntas: essa é da pessoa, com ou sem autorização.
        for (const c of [sem, desligada, com]) {
          await impressoraParou(b, c, c.l[0], { min: 6 });
          await notaSemResposta(b, c, c.l[0].id, { min: 50, tentativas: 12 });
        }
        await daVolta.volta([sem.tenantId]);
        process.env.MISTER_AUTORIZACOES = '';
        try {
          await daVolta.volta([desligada.tenantId]);
          await uso.rotina();
        } finally {
          process.env.MISTER_AUTORIZACOES = '1';
        }
        await daVolta.volta([com.tenantId]);
        expect(await avisos(sem)).toEqual(['impressora aberto', 'nota_sem_resposta aberto']);
        expect(await avisos(desligada)).toEqual(await avisos(sem));
        expect([...(await usos(sem)), ...(await usos(desligada))]).toEqual([]);
        expect(await avisos(com)).toEqual(['nota_sem_resposta aberto']);
        expect(await usos(com)).toMatchObject([{ tipo: 'impressao', situacao: 'saindo' }]);
        // Não deu: a pergunta sai, como hoje.
        await oServidorPegou(com, 'o serviço de impressão não respondeu', 'erro');
        await propostas.conferir();
        expect(await situacoes(com)).toEqual(['falhou']);
        await daVolta.volta([com.tenantId]);
        expect(await avisos(com)).toEqual(await avisos(sem));
      });

      it('a que parou sozinha avisa o presidente uma vez, de dia, e sai calada quando ele assina de novo', async () => {
        const c = await casaPronta();
        const loja = c.l[0].id;
        const { id } = await dar(p, c.presidente, { tipo: 'nota', lojas: [loja], limite: 5 });
        await b.q('update fiscal_config set ativo = false where tenant_id = $1', [c.tenantId]);
        await volta(c);
        const as = (hora: string) => instanteDoRelogio(`${dataNoFuso(new Date())}T${hora}`, FUSO_OPERACAO)!;
        const ler = (hora: string) => situacoesDasAutorizacoes(db(), [c.tenantId], as(hora));
        expect(await ler('03:00')).toEqual([]);
        const [s, ...mais] = await ler('11:00');
        expect(mais).toEqual([]);
        expect(s).toMatchObject({ tenantId: c.tenantId, unidadeId: loja, tipo: 'autorizacao_parou', chave: `autorizacao:${id}`, titulo: expect.stringMatching(/^Uma autorização parou: Consultar a nota de novo, /) });
        expect(s.detalhe).toBe('Ela parou sozinha, porque o certificado da loja venceu. Daqui para a frente, eu pergunto toda vez.\n\nPara ela voltar, só com o seu PIN, em Mister › Autorizações.');
        process.env.MISTER_AUTORIZACOES = '';
        try {
          expect(await ler('11:00')).toEqual([]);
        } finally {
          process.env.MISTER_AUTORIZACOES = '1';
        }
        await b.q('update fiscal_config set ativo = true where tenant_id = $1', [c.tenantId]);
        await dar(p, c.presidente, { tipo: 'nota', lojas: [loja], limite: 5 });
        expect(await ler('11:00')).toEqual([]);
      });

      it('o resumo do dia conta o que saiu sem perguntar, só das lojas da pessoa, e não conta para quem escolheu "na hora"', async () => {
        const c = await casaPronta(2);
        await dar(p, c.presidente, { tipo: 'nota', lojas: c.lojas.map((l) => l.id), limite: 10 });
        await dar(p, c.presidente, { tipo: 'impressao', lojas: c.lojas.map((l) => l.id), limite: 5 });
        const hoje = dataNoFuso(new Date());
        const resumo = (lojas: { id: string }[]) => doDiaNoResumo(db(), { tenantId: c.tenantId, lojas, nivel: 'presidente' } as any, hoje);
        expect(await resumo(c.lojas)).toBeNull();
        await notaSemResposta(b, c, c.l[0].id, { min: 90 });
        await notaSemResposta(b, c, c.l[1].id, { min: 80 });
        const parou = await impressoraParou(b, c, c.l[0]);
        await volta(c);
        await oServidorPegou(c);
        await impressoraVoltou(b, parou.id);
        await propostas.conferir();
        const [linha, daSegunda] = [await resumo(c.lojas), await resumo([c.lojas[1]])];
        expect(linha).toMatch(/^Sem perguntar, com a autorização assinada: /);
        expect(linha).toContain('perguntei 2 vezes à SEFAZ');
        expect(linha).toContain('reiniciei a impressão 1 vez');
        expect(daSegunda).toBe('Sem perguntar, com a autorização assinada: perguntei 1 vez à SEFAZ.');
        await p.salvarAjustes(c.presidente, { contar: 'hora' });
        expect(await resumo(c.lojas)).toBeNull();
        expect(linhaDoResumo([{ tipo: 'religar', feitas: 1, falhas: 1, semResposta: 0 }, { tipo: 'teste', feitas: 2, falhas: 1, semResposta: 1 }])).toBe(
          'Sem perguntar, com a autorização assinada: religuei 1 produto e mandei 2 vias de teste. 2 tentativas não deram certo. 1 ficou sem confirmação.',
        );
      });

      it('conta na hora só quando a empresa escolheu, a quem assinou, e nunca segura o que foi feito', async () => {
        const c = await casaPronta();
        await b.inserir('mister_vinculo', { tenant_id: c.tenantId, colaborador_id: c.presidente.colaboradorId, telefone: '5511911112222', ligado_em: new Date(), ultima_entrada_em: new Date() });
        const vez = jest.spyOn(b.peca(MisterTravasService), 'pedirVez').mockResolvedValue({ pode: true } as any);
        const enviar = b.peca(MisterNumeroService).enviar as jest.Mock;
        await dar(p, c.presidente, { tipo: 'nota', lojas: [c.l[0].id], limite: 10 });
        await notaSemResposta(b, c, c.l[0].id, { min: 80 });
        await volta(c);
        expect(enviar).not.toHaveBeenCalled();
        await p.salvarAjustes(c.presidente, { contar: 'os_dois' });
        const n = await notaSemResposta(b, c, c.l[0].id, { min: 60 });
        await volta(c);
        const [{ id }] = await b.q(`select id::text as id from mister_autorizacao_uso where tenant_id = $1 and o_que = $2`, [c.tenantId, `Nota ${n.numero}`]);
        expect(enviar.mock.calls).toEqual([
          ['5511911112222', { texto: `Perguntou: Nota ${n.numero}. A SEFAZ autorizou a nota nº ${n.numero}.`, botoes: [{ id: `aut:nao_era:${id}`, titulo: 'Não era para fazer' }] }],
        ]);
        vez.mockResolvedValue({ pode: false, motivo: 'quieto' } as any);
        await notaSemResposta(b, c, c.l[0].id, { min: 55 });
        await volta(c);
        expect(enviar).toHaveBeenCalledTimes(1);
        expect(await situacoes(c)).toEqual(['feito', 'feito', 'feito']);
      });
    });
  });
}
