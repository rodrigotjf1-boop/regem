import { randomInt, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import type { AuthUser } from '../../auth/auth-user';
import { cifrar } from '../../common/cifra-segredo';
import { horaNoFuso } from '../../common/data';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { DisputaIfoodService } from '../atendimento/disputa-ifood.service';
import { GestorWhatsappService } from '../atendimento/gestor-whatsapp.service';
import { Pedido99Service } from '../atendimento/pedido-99.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterCentralService } from './mister-central.service';
import { FalhaDoEnvioDoMister, MisterNumeroService } from './mister-numero.service';
import { MisterParaVoceService } from './mister-para-voce.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterParaVoceController } from './mister-para-voce.controller';
import { MisterController } from './mister.controller';
import { comTelefone } from './perfil/perfil-pg.teste-spec';
import type { Bancada, CasaDeTeste } from './quadro/bancada.teste-spec';
import { tipoDoAviso } from './mister-avisos.regras';
import { batizar, DUAS_LOJAS, guardarResposta } from './respostas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// UMA VOZ SÓ (PV2c), com o aplicativo inteiro e um banco de verdade: o caso da Central pelo Mister, uma vez, com o número da loja de reserva, e a
// resposta com o PIN pelo mesmo serviço da tela. O WhatsApp, o iFood e a 99 são de mentira: o que sairia fica anotado.

const PIN = '4826';
const FALA = 'Veio sem o molho, quero meu dinheiro';
const NO_AR = { provedor: 'oficial', ligado: true, situacao: 'conectado', numero: '5511900000000', phoneId: '1' };
const daDisputa = (centavos: number) =>
  JSON.stringify({ plataforma: 'ifood', disputa: { id: 'd1', acao: 'REFUND', acaoAutomatica: 'ACCEPT_CANCELLATION', itens: [{ centavos }], motivosParaAceitar: [], alternativas: [] } });
type Gestor = AuthUser & { mister: string; loja?: string };
interface Cena {
  casa: CasaDeTeste;
  chefe: Gestor;
  /** O gerente da loja A, com os dois números, e o da loja B. */
  gerente: Gestor;
  outro: Gestor;
}

export function provaDaCentral(bancada: () => Bancada): void {
  describe('Uma voz só', () => {
    let b: Bancada;
    let central: any;
    let gestor: any;
    let numero: any;
    let disputa: any;
    let noventaENove: any;
    let avisos: MisterAvisosService;
    let propostas: MisterPropostasService;
    const antes: Record<string, any> = {};
    const peloMister: any[] = [];
    const pelaLoja: any[] = [];
    const aoCanal: any[] = [];
    let falha: Error | null = null;
    let resposta: any = { ok: true };
    let doNumero: any = NO_AR;
    let porQr = false;

    const daLoja = async (casa: CasaDeTeste, u: AuthUser): Promise<string> => {
      const telefone = `55219${randomInt(10_000_000, 99_999_999)}`;
      await b.inserir('gestor_whatsapp', { tenant_id: casa.tenantId, colaborador_id: u.colaboradorId, telefone, ligado_em: new Date(), ultima_entrada_em: new Date() });
      return telefone;
    };
    const cena = async (o: { ligados?: ('caso_decisao' | 'caso_sem_dono')[]; aLojaAvisa?: boolean; daLoja?: boolean } = {}): Promise<Cena> => {
      const casa = await b.novaCasa(2);
      await b.inserir('robo_config', { tenant_id: casa.tenantId, gestor_wa_ligado: o.aLojaAvisa ?? true });
      await b.inserir('cardapio_config', { tenant_id: casa.tenantId, provedor: 'evolution', evolution_instancia: `inst-${randomUUID()}`, evolution_numero: '5521999990000' });
      const pessoas: Gestor[] = [];
      for (const u of [casa.presidente, await b.pessoa(casa, 'gerente', { loja: casa.lojas[0].id, nome: 'Bruna Teste' }), await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id })]) {
        await b.q('update colaborador set pin_hash = $2 where id = $1', [u.colaboradorId, bcrypt.hashSync(PIN, 4)]);
        pessoas.push({ ...u, mister: await comTelefone(b, u), ...(o.daLoja === false ? {} : { loja: await daLoja(casa, u) }) });
      }
      await ligar(casa, o.ligados ?? ['caso_decisao', 'caso_sem_dono']);
      return { casa, chefe: pessoas[0], gerente: pessoas[1], outro: pessoas[2] };
    };
    const ligar = async (casa: CasaDeTeste, tipos: ('caso_decisao' | 'caso_sem_dono')[], ligado = true) => {
      if (tipos.length) await b.peca(MisterAvisosConfigService).salvar(casa.presidente, { regras: tipos.map((tipo) => ({ tipo, ...tipoDoAviso(tipo).padrao, ligado })) });
    };
    const caso = async (c: Cena, o: Record<string, any> = {}): Promise<string> =>
      (
        await b.inserir('atendimento_chamado', {
          tenant_id: c.casa.tenantId, unidade_id: c.casa.lojas[0].id, tipo: 'disputa', canal: 'ifood', cliente: 'Joana P.', pedido_numero: '4521', mensagem: FALA, status: 'aberto',
          prazo_em: new Date(Date.now() + 10 * 60_000), externo_id: `disp-${randomUUID()}`,
          detalhe: daDisputa(1290),
          ...o,
        })
      ).id;
    const semDono = (c: Cena, nivel = 2, mais: object = {}) =>
      caso(c, { tipo: 'erro', canal: 'whatsapp', prazo_em: null, externo_id: null, detalhe: JSON.stringify({ escalado: { em: new Date().toISOString(), nivel } }), ...mais });
    const daCentral = (c: Cena): Promise<number> => gestor.enviarPendentes([c.casa.tenantId]);
    const volta = (c: Cena) => avisos.volta([c.casa.tenantId]);
    const marcas = (id: string): Promise<any[]> => b.q('select colaborador_id, telefone, tipo, nivel, situacao, decisao, erro from aviso_gestor_whatsapp where chamado_id = $1 order by nivel nulls first, colaborador_id', [id]);
    const doMister = async (c: Cena, id: string): Promise<any[]> => b.q("select * from mister_aviso where tenant_id = $1 and chave = $2 order by aberto_em", [c.casa.tenantId, `caso:${id}`]);
    const para = (g: Gestor) => peloMister.filter((m) => m.para === g.mister);
    const vinculos = (g: Gestor) => ({ telefone: g.mister, wamid: null, vinculos: [{ tenantId: g.tenantId, colaboradorId: g.colaboradorId, unidadeId: g.unidadeId ?? null, nivel: g.categoria, empresa: 'x' }] }) as any;
    /** O toque no botão da última mensagem do Mister para esta pessoa, pelo começo do título. */
    const tocar = async (g: Gestor, comeco: string): Promise<any> => {
      const m = [...para(g)].reverse().find((x) => x.botoes?.some((y: any) => y.titulo.startsWith(comeco)));
      if (!m) throw new Error(`nenhuma mensagem com "${comeco}": ${JSON.stringify(para(g))}`);
      const de = peloMister.length;
      expect(await central.tocou(m.botoes.find((y: any) => y.titulo.startsWith(comeco)).id, vinculos(g))).toBe(true);
      return peloMister[de];
    };
    const ate = async <T>(ler: () => Promise<T | null | undefined | false>): Promise<T> => {
      for (let i = 0; i < 200; i++) {
        const v = await ler();
        if (v) return v;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error('não aconteceu a tempo');
    };
    /** O PIN na página do link que a mensagem trouxe. Devolve a última mensagem, com o desfecho. */
    const confirmar = async (g: Gestor, m: any, pin = PIN): Promise<string> => {
      const codigo = String(m.link.url).split('/').pop();
      await propostas.autorizarPeloLink(codigo, pin);
      const [p] = await ate(async () => {
        const r = await b.q("select * from mister_proposta where tenant_id = $1 and link_para = $2 and situacao in ('feita', 'nao_deu')", [g.tenantId, g.colaboradorId]);
        return r.length ? r : null;
      });
      return ate(async () => para(g).map((x) => x.texto as string).find((t) => t.includes(String(p.resultado))));
    };
    const cartoes = async (u: AuthUser, situacao = 'espera') => (await b.peca(MisterParaVoceService).daTela(u, { situacao })).itens.filter((i: any) => ['caso_decisao', 'caso_sem_dono', 'caso_decidir'].includes(i.tipo));

    beforeAll(() => {
      b = bancada();
      central = b.peca(MisterCentralService);
      gestor = b.peca(GestorWhatsappService);
      numero = b.peca(MisterNumeroService);
      disputa = b.peca(DisputaIfoodService);
      noventaENove = b.peca(Pedido99Service);
      avisos = b.peca(MisterAvisosService);
      propostas = b.peca(MisterPropostasService);
      Object.assign(antes, {
        chave: process.env.MISTER_AVISOS_LIGADOS, evolution: gestor.evolution, cloud: gestor.cloud, ifood: disputa.ifood, food99: noventaENove.food99,
        numero: Object.fromEntries(['enviar', 'enviarModelo', 'ler', 'semJanela'].map((m) => [m, Object.getOwnPropertyDescriptor(numero, m)])),
      });
      process.env.MISTER_AVISOS_LIGADOS = '1';
      central.onModuleInit();
      const sair = (lista: any[]) => async (o: any) => {
        if (falha) throw falha;
        lista.push(o);
        return { ok: true, wamid: null };
      };
      numero.enviar = (tel: string, r: any, guardar?: any) => sair(peloMister)({ para: tel, ...r, guardar });
      numero.enviarModelo = (tel: string, modelo: any, valores: string[], toque: any, guardar?: any) => sair(peloMister)({ para: tel, modelo: modelo.nome, valores, toque, guardar });
      numero.ler = async () => doNumero;
      numero.semJanela = async () => porQr;
      const naLoja = (tenantId: string, telefone: string, texto: string) => {
        pelaLoja.push({ tenantId, para: telefone, texto });
        return Promise.resolve({ ok: true });
      };
      gestor.evolution = { enviar: naLoja, enviarEnquete: naLoja };
      const integracaoDoTenant = async (tenantId: string) => ({ id: randomUUID(), tenantId });
      const canal = (nome: string) => async (...a: any[]) => {
        aoCanal.push([nome, ...a.slice(1)]);
        if (resposta instanceof Error) throw resposta;
        return resposta;
      };
      disputa.ifood = { integracaoDoTenant, responderDisputa: canal('disputa') };
      noventaENove.food99 = { integracaoDoTenant, responderCancelamento: canal('cancelamento'), responderReembolso: canal('reembolso') };
    });
    beforeEach(() => {
      for (const l of [peloMister, pelaLoja, aoCanal]) l.length = 0;
      falha = null;
      resposta = { ok: true };
      doNumero = NO_AR;
      porQr = false;
    });
    afterAll(() => {
      gestor.voz = null;
      Object.assign(gestor, { evolution: antes.evolution, cloud: antes.cloud });
      disputa.ifood = antes.ifood;
      noventaENove.food99 = antes.food99;
      for (const [m, d] of Object.entries(antes.numero)) {
        if (d) Object.defineProperty(numero, m, d as PropertyDescriptor);
        else delete numero[m];
      }
      if (antes.chave === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
      else process.env.MISTER_AVISOS_LIGADOS = antes.chave;
    });

    describe('o caso da Central pelo Mister', () => {
      it('desligado de fábrica: o Mister não fala, e o número da loja avisa como sempre', async () => {
        const c = await cena({ ligados: [] });
        const id = await caso(c);
        expect(await central.ondeFala([c.casa.tenantId])).toEqual([]);
        await daCentral(c);
        await volta(c);
        expect([...new Set(pelaLoja.map((m) => m.para))].sort()).toEqual([c.chefe.loja, c.gerente.loja].sort());
        expect([peloMister, await doMister(c, id), await cartoes(c.chefe)]).toEqual([[], [], []]);
      });

      it('com os dois caminhos ligados, cada gestor recebe uma vez, pelo Mister, e o gerente só o da loja dele', async () => {
        const c = await cena();
        const id = await caso(c);
        await Promise.all([daCentral(c), daCentral(c)]);
        await volta(c);
        await daCentral(c);
        await volta(c);
        expect(pelaLoja).toEqual([]);
        expect(peloMister.map((m) => m.para).sort()).toEqual([c.chefe.mister, c.gerente.mister].sort());
        expect((await marcas(id)).map((m) => m.situacao)).toEqual(['enviado', 'enviado']);
        const [doChefe] = para(c.chefe);
        expect(doChefe.texto).toContain(`Joana P. diz: "${FALA}"`);
        expect(doChefe.texto).toContain(`Loja: ${c.casa.lojas[0].nome}.`);
        expect(doChefe.botoes.map((x: any) => x.titulo)).toEqual(['Aceitar · R$ 12,90', 'Recusar']);
        expect(para(c.gerente)[0].texto).not.toContain('Loja: ');
        // Um cartão só, sem o que o cliente escreveu, com a trilha de quem soube.
        const linhas = await doMister(c, id);
        expect(linhas).toHaveLength(1);
        expect(JSON.stringify([linhas[0], doChefe.guardar])).not.toMatch(/Joana|molho/);
        expect(linhas[0].entregas.map((e: any) => [e.destino, e.ok]).sort()).toEqual([['gerente', true], ['presidente', true]]);
        expect([(await cartoes(c.gerente)).length, (await cartoes(c.outro)).length]).toEqual([1, 0]);
      });

      it('quem só tem o Mister também recebe, mesmo com o "Gerente no WhatsApp" desligado', async () => {
        const c = await cena({ aLojaAvisa: false });
        await caso(c);
        await daCentral(c);
        expect([peloMister.length, pelaLoja.length]).toEqual([2, 0]);
      });

      it.each([
        ['a Meta recusou o envio', () => (falha = new FalhaDoEnvioDoMister('meta'))],
        ['o número do Mister caiu', () => (doNumero = { ...NO_AR, situacao: 'caiu' })],
        ['a chave geral foi desligada', () => (doNumero = { ...NO_AR, ligado: false })],
      ])('%s: sai pelo número da loja, uma vez', async (_nome, derrubar) => {
        const c = await cena();
        const id = await caso(c);
        derrubar();
        await daCentral(c);
        falha = null;
        doNumero = NO_AR;
        await daCentral(c);
        await volta(c);
        expect(peloMister).toEqual([]);
        expect([...new Set(pelaLoja.map((m) => m.para))].sort()).toEqual([c.chefe.loja, c.gerente.loja].sort());
        expect((await marcas(id)).map((m) => m.situacao)).toEqual(['enviado', 'enviado']);
      });

      it('sem ligação viva com o Mister, o aviso daquela pessoa sai pelo número da loja', async () => {
        const c = await cena();
        await b.q('update mister_vinculo set telefone = null, ligado_em = null where colaborador_id = $1', [c.gerente.colaboradorId]);
        await caso(c);
        await daCentral(c);
        expect(peloMister.map((m) => m.para)).toEqual([c.chefe.mister]);
        expect([...new Set(pelaLoja.map((m) => m.para))]).toEqual([c.gerente.loja]);
      });

      it('sem o Mister e sem o número da loja, o aviso não se perde: fica como falha e a volta tenta de novo', async () => {
        const c = await cena({ daLoja: false });
        const id = await caso(c);
        falha = new FalhaDoEnvioDoMister('meta');
        await daCentral(c);
        expect((await marcas(id)).map((m) => m.situacao)).toEqual(['falhou', 'falhou']);
        falha = null;
        await b.q("update aviso_gestor_whatsapp set atualizado_em = now() - interval '2 minutes' where chamado_id = $1", [id]);
        await daCentral(c);
        expect(peloMister.map((m) => m.para).sort()).toEqual([c.chefe.mister, c.gerente.mister].sort());
        expect((await marcas(id)).map((m) => m.situacao)).toEqual(['enviado', 'enviado']);
      });

      it('a mesma marca não sai duas vezes, também quando a gravação do primeiro envio se perdeu', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        await b.q("update aviso_gestor_whatsapp set situacao = 'enviando', atualizado_em = now() - interval '5 minutes' where chamado_id = $1", [id]);
        await daCentral(c);
        expect([peloMister.length, pelaLoja.length]).toEqual([2, 0]);
        expect((await marcas(id)).map((m) => m.situacao)).toEqual(['enviado', 'enviado']);
      });

      it.each([
        ['o horário de ficar quieto', 'espera', (g: Gestor) => b.peca(MisterPreferenciaService).salvarQuieto(g as any, { ligado: true, das: horaNoFuso(new Date(Date.now() - 60 * 60_000)), as: horaNoFuso(new Date(Date.now() + 120 * 60_000)) })],
        ['"não me mande isso"', 'guardado', (g: Gestor) => b.peca(MisterPreferenciaService).calar(g as any, { escopo: 'tipo', alvo: 'caso_decisao', motivo: 'nao_mande', ate: null } as any)],
        ['PARAR AVISOS', 'espera', (g: Gestor) => b.q('update mister_vinculo set pausado_em = now() where colaborador_id = $1', [g.colaboradorId])],
      ])('%s: o caso fica em Para você, e não sai pelo número da loja', async (_nome, situacao, pedir) => {
        const c = await cena();
        await pedir(c.gerente);
        const id = await caso(c);
        await daCentral(c);
        await daCentral(c);
        expect([para(c.gerente), pelaLoja]).toEqual([[], []]);
        expect((await marcas(id)).find((m) => m.colaborador_id === c.gerente.colaboradorId)).toMatchObject({ situacao: 'expirado', erro: 'guardado pelo Mister' });
        const [cartao] = await cartoes(c.gerente, situacao);
        expect(cartao).toMatchObject({ tipo: 'caso_decisao', situacao, area: 'Delivery e aplicativos', loja: null });
        expect(cartao.botoes.map((x: any) => x.titulo)).toEqual(['Aceitar · R$ 12,90', 'Recusar', 'Ver o caso']);
        expect(cartao.semResposta).toContain('o iFood aceita sozinho');
        expect(Date.parse(cartao.ate!)).toBeGreaterThan(Date.now());
      });

      it('fora das 24 horas vai o modelo, sem o nome do cliente, e o toque mostra o caso como está', async () => {
        const c = await cena();
        await b.q("update mister_vinculo set ultima_entrada_em = now() - interval '2 days' where tenant_id = $1", [c.casa.tenantId]);
        const id = await caso(c);
        await daCentral(c);
        const [m] = para(c.gerente);
        expect(m.valores.join(' ')).toContain('disputa do iFood no pedido 4521');
        expect(JSON.stringify(m)).not.toMatch(/Joana|molho/);
        expect(await avisos.mostrarPeloToque(m.toque.id, vinculos(c.gerente))).toBe(true);
        expect(para(c.gerente)[1].botoes.map((x: any) => x.titulo)).toEqual(['Aceitar · R$ 12,90', 'Recusar']);
        await b.q("update atendimento_chamado set status = 'resolvido', decisao = 'recusado', resolvido_em = now() where id = $1", [id]);
        await avisos.mostrarPeloToque(m.toque.id, vinculos(c.gerente));
        expect(para(c.gerente)[2].texto).toContain('Este caso já foi encerrado');
      });

      it('pela conexão por QR Code vai sem botões e com o endereço do caso', async () => {
        porQr = true;
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        expect(para(c.gerente)[0].botoes).toBeUndefined();
        expect(para(c.gerente)[0].texto).toContain(`/atendimento?caso=${id}`);
      });
    });

    describe('responder pelo Mister', () => {
      it('recusar a disputa: o motivo, o PIN e a mesma resposta ao iFood; o cartão sai e não volta', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        const motivo = await tocar(c.gerente, 'Recusar');
        expect([motivo.texto, motivo.lista]).toEqual(['Recusar a disputa do pedido 4521.\n\nQual o motivo? A lista é do iFood.', 'Ver os motivos']);
        const m = await tocar(c.gerente, 'Pedido incorreto');
        expect(m.texto).toContain('Recusar a disputa do pedido 4521 (motivo: Pedido incorreto). A resposta vai ao iFood, que aceita uma só.');
        expect(aoCanal).toEqual([]);
        // O pedido do PIN à espera toma o lugar do cartão do aviso.
        expect((await cartoes(c.gerente)).map((x: any) => [x.tipo, x.situacao])).toEqual([['caso_decidir', 'espera']]);
        expect(await confirmar(c.gerente, m)).toContain('Disputa do pedido 4521 recusada. No histórico do caso: Bruna Teste, pelo WhatsApp');
        expect(aoCanal).toHaveLength(1);
        expect(JSON.stringify(aoCanal[0])).toContain('WRONG_ORDER');
        const [linha] = await b.q('select status, decisao, resolvido_por_id from atendimento_chamado where id = $1', [id]);
        expect(linha).toMatchObject({ status: 'resolvido', decisao: 'recusado', resolvido_por_id: c.gerente.colaboradorId });
        expect((await marcas(id)).map((x) => [x.colaborador_id === c.gerente.colaboradorId, x.situacao]).sort()).toEqual([[false, 'expirado'], [true, 'respondido']]);
        const trilha = await b.q("select detalhe, origem from audit_log where tenant_id = $1 and acao = 'decidiu_pelo_whatsapp'", [c.casa.tenantId]);
        expect(trilha).toMatchObject([{ origem: 'whatsapp', detalhe: { pelo: 'mister', acao: 'recusar', final: c.gerente.mister.slice(-4) } }]);
        await volta(c);
        await daCentral(c);
        expect((await doMister(c, id)).map((a) => [a.situacao, a.dados.fechou])).toEqual([['resolvido', 'respondido']]);
        // O outro gestor toca depois: fica sabendo quem respondeu, e nada vai de novo ao iFood.
        expect((await tocar(c.chefe, 'Aceitar')).texto).toContain('Bruna Teste já respondeu');
        expect(aoCanal).toHaveLength(1);
      });

      it('respondido na tela, o botão deixa de valer e o cartão fecha', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        await disputa.responder(c.chefe, id, { acao: 'recusar', motivo: 'WRONG_ORDER', pin: PIN });
        expect(aoCanal.splice(0)).toHaveLength(1);
        const { texto } = await tocar(c.gerente, 'Aceitar');
        expect(texto).toMatch(/já respondeu às \d\d:\d\d, no Regem: recusou\. Nada foi enviado de novo\./);
        expect([aoCanal, (await doMister(c, id))[0].situacao, await cartoes(c.gerente)]).toEqual([[], 'resolvido', []]);
      });

      it('com o link já aberto, o caso respondido por outro não vai de novo', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        const m = await tocar(c.gerente, 'Aceitar');
        await b.q("update atendimento_chamado set status = 'resolvido', decisao = 'recusado', resolvido_em = now(), resolvido_por_id = $2 where id = $1", [id, c.chefe.colaboradorId]);
        expect(await confirmar(c.gerente, m)).toContain('Nada foi enviado de novo.');
        expect(aoCanal).toEqual([]);
      });

      it('o PIN errado não responde nada', async () => {
        const c = await cena();
        await caso(c);
        await daCentral(c);
        const m = await tocar(c.gerente, 'Aceitar');
        const vista = await propostas.autorizarPeloLink(String(m.link.url).split('/').pop(), '0000');
        expect(vista).toMatchObject({ estado: 'proposta', restam: 4 });
        expect(aoCanal).toEqual([]);
      });

      it('o limite que baixou e o valor que mudou depois da mensagem param a resposta', async () => {
        const c = await cena();
        const [um, dois] = [await caso(c, { detalhe: daDisputa(4500) }), await caso(c, { detalhe: daDisputa(4500), unidade_id: c.casa.lojas[1].id })];
        await daCentral(c);
        const m1 = await tocar(c.gerente, 'Aceitar');
        await b.q('update robo_config set gestor_wa_limite_centavos = 3000 where tenant_id = $1', [c.casa.tenantId]);
        expect(await confirmar(c.gerente, m1)).toContain('o valor passa do limite de "Aceitar pelo WhatsApp até"');
        await b.q('update robo_config set gestor_wa_limite_centavos = 10000 where tenant_id = $1', [c.casa.tenantId]);
        const m2 = await tocar(c.outro, 'Aceitar');
        await b.q(`update atendimento_chamado set detalhe = jsonb_set(detalhe, '{disputa,itens}', '[{"centavos": 5200}]') where id = $1`, [dois]);
        expect(await confirmar(c.outro, m2)).toContain('valor mudou depois da mensagem: era R$ 45,00 e agora é R$ 52,00');
        expect([aoCanal, (await b.q('select count(*)::int as n from atendimento_chamado where id in ($1, $2) and status = $3', [um, dois, 'aberto']))[0].n]).toEqual([[], 2]);
      });

      it('a plataforma que não confirma: a pessoa lê para conferir o caso, e nada diz que deu certo', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        const m = await tocar(c.gerente, 'Aceitar');
        resposta = Object.assign(new Error('connect ETIMEDOUT 10.0.0.1:443'), { code: 'ETIMEDOUT' });
        const texto = await confirmar(c.gerente, m);
        expect(texto).toContain('Confira o caso em Atendimento antes de responder de novo.');
        expect(texto).not.toContain('ETIMEDOUT');
        expect((await b.q('select status from atendimento_chamado where id = $1', [id]))[0].status).toBe('aberto');
      });

      it('quem perdeu o acesso à loja, e o aviso desligado no meio, não respondem; o desligado leva ao caso', async () => {
        const c = await cena();
        await caso(c);
        await daCentral(c);
        const m = await tocar(c.gerente, 'Aceitar');
        await b.q('update colaborador set unidade_id = $2 where id = $1', [c.gerente.colaboradorId, c.casa.lojas[1].id]);
        expect((await tocar(c.gerente, 'Recusar')).texto).toBe('Este caso não é mais para você: o seu acesso mudou.');
        expect(await confirmar(c.gerente, m)).toContain('o seu acesso a este caso mudou. Nada foi enviado.');
        await ligar(c.casa, ['caso_decisao'], false);
        expect(await tocar(c.chefe, 'Recusar')).toMatchObject({ texto: expect.stringContaining('Este aviso foi desligado'), link: { titulo: 'Ver o caso' } });
        expect(aoCanal).toEqual([]);
      });

      it('o cancelamento da 99: o motivo da lista dela, pela mesma porta', async () => {
        const c = await cena();
        await caso(c, { tipo: 'cancelamento_99', canal: '99food', detalhe: JSON.stringify({ plataforma: '99food', pedido99: { tipo: 'cancelamento', pedidoExterno: 'p-99', applyId: 'ap-1', motivoDoCliente: FALA, motivosDeRecusa: ['preparing', 'prepared'], motivosDoReembolso: [], fotos: [] } }) });
        await daCentral(c);
        await tocar(c.chefe, 'Recusar');
        const m = await tocar(c.chefe, 'O pedido já está pronto');
        await confirmar(c.chefe, m);
        expect(aoCanal).toHaveLength(1);
        expect(JSON.stringify(aoCanal[0])).toContain('prepared');
      });

      it('o pedido sem o PIN vence: a pessoa fica sabendo, e o cartão do caso volta', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        await tocar(c.gerente, 'Aceitar');
        await b.q("update mister_proposta set vence_em = now() - interval '1 second' where tenant_id = $1", [c.casa.tenantId]);
        await propostas.vencer();
        expect(para(c.gerente).at(-1).texto).toContain('O pedido para aceitar a disputa do pedido 4521, devolvendo R$ 12,90 venceu às');
        expect((await cartoes(c.gerente)).filter((x: any) => x.situacao === 'espera').map((x: any) => x.tipo)).toEqual(['caso_decisao']);
        expect([aoCanal, (await marcas(id)).length]).toEqual([[], 2]);
      });
    });

    describe('o caso que ninguém pegou', () => {
      it('avisa uma vez por nível, no mesmo cartão, e conta quem pegou pelo mesmo caminho', async () => {
        const c = await cena();
        const id = await semDono(c, 3);
        await daCentral(c);
        await b.q(`update atendimento_chamado set detalhe = jsonb_set(detalhe, '{escalado,nivel}', '2') where id = $1`, [id]);
        await daCentral(c);
        await daCentral(c);
        await volta(c);
        expect(para(c.gerente).map((m) => /\*(.+?)\*/.exec(m.texto)![1])).toEqual(['URGENTE', 'MUITO URGENTE']);
        expect((await marcas(id)).map((m) => m.nivel)).toEqual([2, 2, 3, 3]);
        const [cartao, ...mais] = await doMister(c, id);
        expect([mais, cartao.titulo]).toEqual([[], `${c.casa.lojas[0].nome} · ninguém pegou um caso muito urgente`]);
        const quem = await b.pessoa(c.casa, 'gerente', { loja: c.casa.lojas[0].id, nome: 'Rita Teste' });
        await b.q('update atendimento_chamado set responsavel_id = $2, pego_em = now() where id = $1', [id, quem.colaboradorId]);
        await gestor.avisarQuemPegou([c.casa.tenantId]);
        await gestor.avisarQuemPegou([c.casa.tenantId]);
        expect(para(c.gerente).slice(2).map((m) => m.texto)).toEqual([expect.stringMatching(/^✅ Rita pegou o caso de Joana às \d\d:\d\d\. Não precisa fazer nada\.$/)]);
        await volta(c);
        expect([(await doMister(c, id))[0].situacao, pelaLoja]).toEqual(['resolvido', []]);
      });

      it('um dos dois avisos ligado não leva o outro', async () => {
        const c = await cena({ ligados: ['caso_sem_dono'] });
        await caso(c);
        await semDono(c);
        await daCentral(c);
        expect(peloMister).toHaveLength(2);
        expect(peloMister.every((m) => m.texto.includes('Ninguém pegou ainda'))).toBe(true);
        expect(pelaLoja.length).toBeGreaterThan(0);
        expect(pelaLoja.some((m) => m.texto.includes('Ninguém pegou'))).toBe(false);
      });

      it('no "passei mal", quem só tem o Mister conta como a primeira pessoa a ser chamada', async () => {
        const c = await cena({ daLoja: false });
        const sinais = JSON.stringify([{ codigo: 'passou_mal', nivel: 1, texto: 'Diz que passou mal' }]);
        const id = await semDono(c, 1, { sinais });
        await daCentral(c);
        expect(peloMister.map((m) => m.para)).toEqual([c.gerente.mister]);
        await b.q(`update atendimento_chamado set detalhe = jsonb_set(detalhe, '{escalado,em}', to_jsonb(now() - interval '6 minutes')) where id = $1`, [id]);
        await daCentral(c);
        expect(peloMister.map((m) => m.para)).toEqual([c.gerente.mister, c.chefe.mister]);
      });
    });

    describe('a volta dos avisos do Mister', () => {
      it('não fecha o aviso que a Central abriu no meio dela, e fecha quando o caso acaba', async () => {
        const c = await cena();
        const id = await caso(c);
        const antiga = jest.spyOn(central, 'situacoes').mockImplementationOnce(async () => {
          await daCentral(c);
          return [];
        });
        await volta(c);
        antiga.mockRestore();
        expect((await doMister(c, id)).map((a) => a.situacao)).toEqual(['aberto']);
        await b.q("update atendimento_chamado set status = 'resolvido', resolvido_em = now() where id = $1", [id]);
        const quantas = peloMister.length;
        await volta(c);
        expect((await doMister(c, id)).map((a) => a.situacao)).toEqual(['resolvido']);
        expect(peloMister).toHaveLength(quantas);
      });

      it('desligar o aviso fecha o cartão e devolve o caso novo ao número da loja', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        await ligar(c.casa, ['caso_decisao', 'caso_sem_dono'], false);
        await volta(c);
        expect((await doMister(c, id)).map((a) => a.situacao)).toEqual(['resolvido']);
        peloMister.length = 0;
        await caso(c, { pedido_numero: '4522' });
        await daCentral(c);
        expect([peloMister, [...new Set(pelaLoja.map((m) => m.para))].length]).toEqual([[], 2]);
      });

      it('sem conseguir ler os casos, os avisos abertos ficam como estão', async () => {
        const c = await cena();
        const id = await caso(c);
        await daCentral(c);
        const queda = jest.spyOn(gestor, 'casosQuePedemGestor').mockRejectedValue(new Error('banco fora'));
        await volta(c);
        queda.mockRestore();
        expect((await doMister(c, id)).map((a) => a.situacao)).toEqual(['aberto']);
      });
    });

    // Pela TELA de Para você, com o envio de verdade: o que o Mister responde ao toque volta para ela, e não sai pelo número.
    it('respostas do roteiro: os dois avisos ligados e o caso respondido em Para você, com o PIN de aprovação', async () => {
      const c = await cena({ ligados: [] });
      await batizar(b, c.casa, DUAS_LOJAS);
      await b.q(`update colaborador set nome = 'Carlos Lima' where id = $1`, [c.outro.colaboradorId]);
      const doMisterNaTela = (metodo: string, o: Record<string, any> = {}) => pelaRota(b.peca(MisterController), metodo, { user: c.chefe, ...o });
      const paraVoce = (user: AuthUser, metodo: string, o: Record<string, any> = {}) => pelaRota(b.peca(MisterParaVoceController), metodo, { user, ...o });
      const lista = (user: AuthUser, situacao = 'espera') => paraVoce(user, 'listar', { query: { situacao } });

      guardarResposta('avisos · de fábrica', await doMisterNaTela('avisosDaTela'));
      guardarResposta('relatórios', await doMisterNaTela('relatoriosDaTela'));
      const ligados = await doMisterNaTela('salvarAvisos', { body: { regras: (['caso_decisao', 'caso_sem_dono'] as const).map((tipo) => ({ tipo, ...tipoDoAviso(tipo).padrao, ligado: true })) } });
      guardarResposta('avisos · com os dois da Central', ligados);
      const id = await caso(c);
      await semDono(c, 2, { pedido_numero: '4522', unidade_id: c.casa.lojas[1].id });
      await daCentral(c);
      expect(peloMister.length).toBeGreaterThan(0);

      // O `enviar` é o de verdade; o que sairia pela rede, embaixo dele, continua de mentira.
      const deMentira = numero.enviar;
      delete numero.enviar;
      numero.enviarResposta = async (tel: string, r: any) => {
        peloMister.push({ para: tel, ...r });
        return { wamid: null, pelo: 'oficial' };
      };
      const saiu = peloMister.length;
      // A frase secreta fica cifrada com a chave do servidor: sem ela, a tela manda não digitar o PIN, e o campo não existe.
      const segredosDeAntes = process.env.SEGREDOS_CHAVE;
      process.env.SEGREDOS_CHAVE = Buffer.alloc(32, 7).toString('base64');
      try {
        const comOsCasos = await lista(c.chefe);
        guardarResposta('casos · presidente', comOsCasos);
        guardarResposta('casos · gerente', await lista(c.gerente));
        const cartao = comOsCasos.itens.find((i: any) => i.tipo === 'caso_decisao');
        expect(cartao.botoes.map((x: any) => [x.titulo, x.nivel])).toEqual([['Aceitar · R$ 12,90', 'ao_pin'], ['Recusar', 'ao_pin'], ['Ver o caso', 'toque']]);
        const naTela = async (botao: string): Promise<any> => paraVoce(c.chefe, 'tocar', { params: { id: cartao.id }, body: { botao } });
        const motivos = await naTela(cartao.botoes.find((x: any) => x.titulo === 'Recusar').id);
        expect(motivos.respostas).toMatchObject([{ texto: 'Recusar a disputa do pedido 4521.\n\nQual o motivo? A lista é do iFood.' }]);
        guardarResposta('casos · os motivos', motivos);
        const pede = await naTela(motivos.respostas[0].botoes.find((x: any) => x.titulo === 'Pedido incorreto').id);
        expect(pede.respostas[0].texto).toContain('Recusar a disputa do pedido 4521 (motivo: Pedido incorreto).');
        guardarResposta('casos · pede o PIN', pede);
        const aguardando = await lista(c.chefe);
        guardarResposta('casos · com o pedido do PIN', aguardando);
        const pedido = aguardando.itens.find((i: any) => i.tipo === 'caso_decidir');
        expect(aguardando.itens.some((i: any) => i.id === cartao.id)).toBe(false);

        const pin = (metodo: string, body?: unknown) => paraVoce(c.chefe, metodo, { params: { id: pedido.id }, body });
        guardarResposta('pin · falta criar', await pin('verComPin'));
        await b.inserir('mister_aprovacao', { tenant_id: c.casa.tenantId, colaborador_id: c.chefe.colaboradorId, pin_hash: bcrypt.hashSync('582731', 4), frase: cifrar('bolo de fubá quente'), criado_em: new Date(Date.now() - 30 * 86_400_000) });
        const vista = await pin('verComPin');
        expect(vista.pin).toEqual({ tipo: 'aprovacao', frase: 'bolo de fubá quente' });
        guardarResposta('pin · a conferência', vista);
        const errado = await pin('autorizar', { versao: vista.versao, pin: '582732' });
        expect(errado).toMatchObject({ estado: 'proposta', restam: 4 });
        guardarResposta('pin · errado', errado);
        expect(aoCanal).toEqual([]);
        guardarResposta('pin · fazendo', await pin('autorizar', { versao: vista.versao, pin: '582731' }));
        const feito = await ate(async () => {
          const v = await pin('verComPin');
          return v.estado === 'feito' && v;
        });
        expect(feito.resultado).toContain('Disputa do pedido 4521 recusada.');
        guardarResposta('pin · feito', feito);
        expect([aoCanal.length, (await b.q('select status from atendimento_chamado where id = $1', [id]))[0].status]).toEqual([1, 'resolvido']);
        guardarResposta('casos · depois de responder', await lista(c.chefe));
        guardarResposta('casos · feitas', await lista(c.chefe, 'feita'));
        // O que ela leu na tela não saiu também pelo WhatsApp: só o desfecho, uma vez.
        await ate(async () => peloMister.length > saiu);
        expect(peloMister.slice(saiu)).toMatchObject([{ para: c.chefe.mister, texto: expect.stringContaining('Disputa do pedido 4521 recusada.') }]);
      } finally {
        delete numero.enviarResposta;
        numero.enviar = deMentira;
        if (segredosDeAntes === undefined) delete process.env.SEGREDOS_CHAVE;
        else process.env.SEGREDOS_CHAVE = segredosDeAntes;
      }
    }, 60_000);
  });
}
