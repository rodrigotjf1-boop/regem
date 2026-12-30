import type { AuthUser } from '../../auth/auth-user';
import { IDEIA_SEM_PRESSA, LEI_DA_PRESSA, PORQUE_NAO_PODE } from '../../common/texto-que-promete-pressa';
import { CampanhaService } from '../campanha/campanha.service';
import { CardapioService } from '../cardapio/cardapio.service';
import { recusou, TEXTO_QUE_PROMETE, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { SaudeTextosService } from './saude-textos.service';
import { segurarPressa, textosDoModelo } from './segurar-pressa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TEXTO QUE PROMETE PRESSA (SST-13), pelas portas de verdade: a campanha, o cupom, os banners e a frase do cardápio. Segura antes de gravar,
// diz o trecho e a ideia, só o presidente libera, e nada do que já está no ar sai.

export function provaDaPressa(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const PROMETE = 'Passou de 40 minutos, o lanche é grátis!';
  const nada = undefined as any;
  /** O número da loja: por QR Code, ou o oficial, que só manda por modelo. */
  const campanhas = (provedor: 'evolution' | 'cloud' = 'evolution') =>
    new CampanhaService(banco.db, nada, { resolver: async () => ({ provedor, instancia: 'loja-1' }) } as any, { limiteEnvio: async () => null } as any);
  const cardapio = () => new CardapioService(banco.db, nada, nada, nada, nada, nada, { emit: () => true } as any, nada);
  const textos = () => new SaudeTextosService(banco.db, banco.auditoria);
  /** O que a porta respondeu: o código e o que a tela mostra. */
  const segurou = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e: any) {
      const r = e.getResponse?.();
      if (r?.code === 'PROMETE_PRESSA') return { status: e.getStatus(), ...r };
      throw e;
    }
    throw new Error('publicou');
  };
  const gravados = (t = T) =>
    q(`select id::text as id, unidade_id::text as loja, onde, de_id::text as de, nome, trecho, que, anotado_por_nome as quem, decisao, decidido_por_nome as por from sst_texto where tenant_id = $1 order by ordem`, [t]);
  const quantas = async (tabela: string) => (await q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [T]))[0].n;
  const decidir = (u: AuthUser, r: any, decisao: string) => Promise.all(r.details.textos.map((x: any) => textos().decidir(u, null, r.details.loja, x.id, { decisao })));

  describe('o texto que promete pressa, antes de ir ao ar', () => {
    const gente = async () => ({
      paula: await banco.usuario(T, 'Paula Presidente', 'presidente', null), marina: await banco.usuario(T, 'Marina', 'gerente', banco.centro), diego: await banco.usuario(T, 'Diego', 'gerente', banco.centro),
    });
    const criar = (u: AuthUser, mensagem: string, o: Record<string, unknown> = {}, svc = campanhas()) => svc.criar(T, u.colaboradorId!, u.unidadeId ?? null, { segmento: 'todos', mensagem, ...o });

    it('a campanha não é criada: a pessoa recebe o trecho, o porquê, a ideia e a lei, e o mesmo texto espera uma vez só', async () => {
      const { marina } = await gente();
      const r = await segurou(criar(marina, TEXTO_QUE_PROMETE));
      expect(r).toEqual({
        status: 409,
        code: 'PROMETE_PRESSA',
        message: 'Não foi ao ar: "Passou de 40 minutos, o lanche é grátis!" promete pressa na entrega. Troque o texto, ou o presidente libera em Pessoas › Saúde e segurança.',
        details: { textos: [{ id: expect.any(String), nome: 'Campanha', trecho: PROMETE, porque: PORQUE_NAO_PODE.atraso }], ideia: IDEIA_SEM_PRESSA, lei: LEI_DA_PRESSA, loja: banco.centro.id },
      });
      expect([await quantas('campanha'), await quantas('campanha_envio')]).toEqual([0, 0]);
      expect(await gravados()).toEqual([
        { id: r.details.textos[0].id, loja: banco.centro.id, onde: 'campanha', de: null, nome: 'Campanha', trecho: PROMETE, que: 'atraso', quem: 'Marina', decisao: null, por: null },
      ]);
      // De novo, e duas ao mesmo tempo: é o mesmo texto esperando.
      const outras = await Promise.all([segurou(criar(marina, TEXTO_QUE_PROMETE)), segurou(criar(marina, `Só hoje! ${PROMETE}`))]);
      expect(outras.map((x) => x.details.textos[0].id)).toEqual([r.details.textos[0].id, r.details.textos[0].id]);
      expect((await gravados()).length).toBe(1);
    });

    it('a variante B e duas promessas no mesmo texto vão juntas, para arrumar de uma vez', async () => {
      const { marina } = await gente();
      const r = await segurou(criar(marina, `Atrasou, é grátis. Hoje tem combo. ${PROMETE}`, { mensagemB: 'O entregador mais rápido da semana ganha R$ 100' }));
      expect(r.details.textos.map((x: any) => [x.trecho, x.porque])).toEqual([
        ['Atrasou, é grátis.', PORQUE_NAO_PODE.atraso], [PROMETE, PORQUE_NAO_PODE.atraso], ['O entregador mais rápido da semana ganha R$ 100', PORQUE_NAO_PODE.disputa],
      ]);
      expect((await gravados()).map((x) => x.que)).toEqual(['atraso', 'atraso', 'disputa']);
    });

    it('o presidente libera e o trecho passa dali em diante, só nesta empresa', async () => {
      const { paula, marina } = await gente();
      const r = await segurou(criar(marina, TEXTO_QUE_PROMETE));
      expect(await recusou(textos().decidir(marina, banco.centro.id, banco.centro.id, r.details.textos[0].id, { decisao: 'publicou' }))).toEqual([403, 'NIVEL', expect.any(String)]);
      await decidir(paula, r, 'publicou');
      expect(await criar(marina, TEXTO_QUE_PROMETE)).toMatchObject({ id: expect.any(String) });
      expect(await criar(marina, `De novo no bairro. ${PROMETE}`)).toMatchObject({ id: expect.any(String) });
      expect((await gravados()).map((x) => [x.decisao, x.por])).toEqual([['publicou', 'Paula Presidente']]);
      // Outra frase ainda espera, e a vizinha não herda a liberação.
      await segurou(criar(marina, 'Atrasou, é grátis'));
      const vizinha = await segurou(campanhas().criar(T2, null, null, { segmento: 'todos', mensagem: TEXTO_QUE_PROMETE }));
      expect((await gravados(T2)).map((x) => x.id)).toEqual([vizinha.details.textos[0].id]);
    });

    it('quem troca o texto tira o dele da espera, e o de outra pessoa continua', async () => {
      const { marina, diego } = await gente();
      await segurou(criar(marina, TEXTO_QUE_PROMETE));
      await segurou(criar(diego, 'Atrasou, é grátis'));
      await criar(marina, 'Hoje tem frete grátis no bairro. Pronto em 40 minutos.');
      expect((await gravados()).map((x) => [x.quem, x.decisao, x.por])).toEqual([['Marina', 'trocou', 'Marina'], ['Diego', null, null]]);
    });

    it('o modelo do WhatsApp oficial é lido inteiro: o rodapé, os botões e os cartões também prometem', async () => {
      const { marina } = await gente();
      await q(`alter table whatsapp_template add column if not exists botoes jsonb, add column if not exists cards jsonb, add column if not exists lto_texto text`);
      await banco.novo('whatsapp_template', { tenant_id: T, nome: 'combo_da_semana', corpo: 'Hoje tem combo, {{1}}.', rodape: 'Atrasou, é grátis', cards: JSON.stringify([{ corpo: PROMETE, botoes: [{ texto: 'Pedir' }] }]) });
      const r = await segurou(criar(marina, 'Hoje tem combo.', { templateNome: 'combo_da_semana' }, campanhas('cloud')));
      expect(r.details.textos.map((x: any) => x.trecho)).toEqual(['Atrasou, é grátis', PROMETE]);
      expect(await quantas('campanha')).toBe(0);
      expect(await textosDoModelo(banco.db, T2, 'combo_da_semana', null)).toEqual([]);
    });

    it('a campanha pausada que promete não volta a mandar sem o presidente; pausar nunca espera', async () => {
      const { paula, marina } = await gente();
      const id = await banco.novo('campanha', { tenant_id: T, segmento: 'todos', mensagem: TEXTO_QUE_PROMETE, status: 'enviando', criado_em: '2027-02-10T02:30:00Z' });
      const como = async () => (await q(`select status from campanha where id = $1`, [id]))[0].status;
      expect(await campanhas().pausar(T, id, true, marina.colaboradorId)).toEqual({ ok: true, status: 'pausada' });
      const r = await segurou(campanhas().pausar(T, id, false, marina.colaboradorId));
      expect([await como(), r.details.textos[0].nome]).toEqual(['pausada', 'Campanha de 09/02/2027']);
      expect((await gravados())[0]).toMatchObject({ onde: 'campanha', de: id });
      await decidir(paula, r, 'publicou');
      expect(await campanhas().pausar(T, id, false, marina.colaboradorId)).toEqual({ ok: true, status: 'enviando' });
    });

    it('o cupom: o nome espera, o desligado se guarda, e o que já valia com o mesmo nome continua valendo', async () => {
      const { marina } = await gente();
      const cupom = (o: Record<string, unknown>) => cardapio().criarCupom(T, null, { codigo: 'volta10', tipo: 'percentual', valor: 10, ...o }, marina.colaboradorId);
      const r = await segurou(cupom({ nome: 'Atrasou? 10% de desconto' }));
      expect(r.details).toMatchObject({ textos: [{ nome: 'Cupom VOLTA10', trecho: 'Atrasou? 10% de desconto' }], loja: banco.centro.id });
      expect([await quantas('cupom'), (await gravados())[0].loja]).toEqual([0, null]);
      await cupom({ nome: 'Atrasou? 10% de desconto', ativo: false });
      expect((await gravados()).map((x) => x.decisao)).toEqual([null]);
      await segurou(cupom({ nome: 'Atrasou? 10% de desconto', ativo: true }));
      expect((await q(`select ativo from cupom where tenant_id = $1`, [T]))[0].ativo).toBe(false);
      // Já estava no ar: mudar o valor não o segura. Trocar o nome fecha o que esperava.
      await q(`update cupom set ativo = true where tenant_id = $1`, [T]);
      expect(Number((await cupom({ nome: 'Atrasou? 10% de desconto', valor: 15 })).valor)).toBe(15);
      expect((await gravados()).every((x) => x.decisao === 'trocou')).toBe(true);
    });

    it('os banners: a lista fica como estava, a promessa nova espera e a que o cliente já lê passa', async () => {
      const { marina } = await gente();
      const lidos = async () => (await q(`select id::text as id from banner where tenant_id = $1`, [T])).map((x) => x.id);
      const salvar = async (lista: any[]) => cardapio().setBanners(T, null, lista.map((b) => ({ imagemRef: 'img', ...b })), await lidos(), marina.colaboradorId);
      const antigo = { titulo: 'Combo da casa', textoChamada: 'Se atrasar, a pizza sai de graça.' };
      await banco.novo('banner', { tenant_id: T, imagem_ref: 'img', titulo: antigo.titulo, texto_chamada: antigo.textoChamada, ativo: true });
      const r = await segurou(salvar([antigo, { titulo: 'Sexta', textoTitulo: 'Atrasou, é grátis' }, { textoChamada: PROMETE }, { titulo: 'Desligado', descricao: 'Demorou? Não paga!', ativo: false }]));
      expect(r.details.textos.map((x: any) => [x.nome, x.trecho])).toEqual([['Sexta', 'Atrasou, é grátis'], ['Banner 3', PROMETE]]);
      expect((await q(`select titulo from banner where tenant_id = $1`, [T])).map((x) => x.titulo)).toEqual(['Combo da casa']);
      expect((await salvar([{ titulo: 'Sexta', textoTitulo: 'Hoje tem combo' }, antigo])).map((b: any) => b.titulo)).toEqual(['Sexta', 'Combo da casa']);
      expect((await gravados()).map((x) => x.decisao)).toEqual(['trocou', 'trocou']);
    });

    it('a frase do cardápio: só a que mudou é lida, e salvar outro ajuste não mexe no que espera', async () => {
      const { paula } = await gente();
      await banco.novo('cardapio_config', { tenant_id: T, unidade_id: banco.centro.id, token: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, ativo: true, subtitulo: 'Hambúrguer na brasa' });
      const salvar = (dto: any) => cardapio().setConfig(T, banco.centro.id, dto, 'presidente', paula.colaboradorId);
      const r = await segurou(salvar({ subtitulo: 'Entrega em 30 minutos ou é grátis', aberto: false }));
      expect(r.details.textos).toMatchObject([{ nome: 'Frase do cardápio', trecho: 'Entrega em 30 minutos ou é grátis' }]);
      expect(await salvar({ parcelasMax: 3 })).toMatchObject({ subtitulo: 'Hambúrguer na brasa', aberto: true, parcelasMax: 3 });
      expect((await gravados()).map((x) => [x.loja, x.decisao])).toEqual([[banco.centro.id, null]]);
      await decidir(paula, r, 'publicou');
      expect(await salvar({ subtitulo: 'Entrega em 30 minutos ou é grátis' })).toMatchObject({ subtitulo: 'Entrega em 30 minutos ou é grátis' });
      // Com ela gravada, ligar e desligar o cardápio nunca para por causa dela.
      expect(await salvar({ ativo: false })).toMatchObject({ ativo: false });
      expect(await salvar({ ativo: true })).toMatchObject({ ativo: true });
    });

    it('o ajuste desligado publica sem esperar; sem a peça ou no servidor da loja, o banco nem é lido', async () => {
      const { marina } = await gente();
      await banco.novo('sst_ajuste', { tenant_id: T, segurar_pressa: false });
      expect(await criar(marina, TEXTO_QUE_PROMETE)).toMatchObject({ id: expect.any(String) });
      expect(await gravados()).toEqual([]);
      const semBanco = { execute: () => { throw new Error('leu o banco'); } } as any;
      const pede = () => segurarPressa(semBanco, { tenantId: T, unidadeId: null, onde: 'campanha', quemId: null }, [{ deId: null, nome: 'Campanha', textos: [PROMETE] }]);
      await expect(pede()).rejects.toThrow('leu o banco');
      const antes = { ...process.env };
      try {
        process.env.EDGE_MODE = 'true';
        await (await pede())();
        delete process.env.EDGE_MODE;
        delete process.env.SAUDE_E_SEGURANCA;
        await (await pede())();
        expect(await textosDoModelo(semBanco, T, 'combo_da_semana', null)).toEqual([]);
      } finally {
        delete process.env.EDGE_MODE;
        process.env.SAUDE_E_SEGURANCA = antes.SAUDE_E_SEGURANCA;
      }
    });

    it('a loja de outra empresa no corpo do pedido não entra na linha, e o que falha ao fechar não desfaz a publicação', async () => {
      const deles = await banco.loja(T2, 'Loja da vizinha');
      const r = await segurou(segurarPressa(banco.db, { tenantId: T, unidadeId: deles.id, onde: 'banner', quemId: null }, [{ deId: null, nome: 'Banner 1', textos: [PROMETE] }]));
      expect([(await gravados())[0].loja, r.details.loja]).toEqual([null, banco.centro.id]);
      const publicado = await segurarPressa(banco.db, { tenantId: T, unidadeId: null, onde: 'banner', quemId: 'sem id' }, [{ deId: null, nome: 'Banner 1', textos: ['Hoje tem combo'] }]);
      await publicado();
      expect((await gravados())[0].decisao).toBe('trocou');
      const cai = { execute: async () => { throw new Error('o banco caiu'); } } as any;
      await expect((await segurarPressa(cai, { tenantId: T, unidadeId: null, onde: 'banner', quemId: null }, []))()).resolves.toBeUndefined();
    });
  });
}
