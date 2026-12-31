import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { somarDias } from '../../common/horario-da-data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import {
  abrirABancada, as, DIA, DIA_DA_SEMANA, doZero, PIN, PIN_ERRADO, portasDa, recusado, SEMANA, turnosDoIfood, URL_PG, type Bancada, type Casa, type NovoProduto, type Portas,
} from './aplicativos.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ARRUMAR, pelas portas da tela e com o Postgres de verdade: um toque, a prévia com o PIN, "é de propósito", "já mudei" e a loja inteira. O iFood,
// a 99, o totem e a ligação de cada um são falsos; o que vai para a fila deles é conferido na fila de verdade.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('acoes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('arrumar nos aplicativos (Postgres, aplicativos falsos)', () => {
  let b: Bancada;
  let p: Portas;
  let casa: Casa;
  let ana: AuthUser;
  let gil: AuthUser;
  let loja: string;

  beforeAll(async () => {
    b = await abrirABancada('aplicativos_acoes');
  }, 180_000);
  afterAll(() => b?.fechar());
  const abrirCasa = async (o?: Parameters<Bancada['novaEmpresa']>[0]): Promise<void> => {
    casa = await b.novaEmpresa(o);
    loja = casa.lojas[0];
    ana = await casa.pessoa('Ana', 'presidente', { pin: true });
    gil = await casa.pessoa('Gil', 'gerente', { unidade: loja });
  };
  beforeEach(async () => {
    Object.assign(b.falsos, doZero());
    p = portasDa(b);
    await abrirCasa();
  });

  /** Lê tudo o que os aplicativos mostram e compara, como a rotina faz. */
  const olhar = async (hhmm = '11:06', dia = DIA): Promise<string[]> => {
    await p.quadro.reler(ana, loja, as(hhmm, dia));
    return casa.vivos();
  };
  const cadastrar = async (...l: NovoProduto[]): Promise<string[]> => {
    const ids: string[] = [];
    for (const x of l) ids.push(await casa.produto(x));
    await casa.filasAndaram();
    return ids;
  };
  /** Os ids da linha da tela, pelo assunto. */
  const linha = async (assunto: string, u: AuthUser = ana, hhmm = '11:07') => {
    const l = (await p.quadro.ler(u, loja, as(hhmm))).linhas.find((x) => x.assunto === assunto);
    if (!l) throw new Error(`a tela não tem ${assunto}`);
    return l;
  };
  const fila = async (tipo: string) =>
    (await b.q(
      `select 'ifood' as app, situacao from orzuni_envio where tenant_id = $1 and tipo = $2 union all select '99food', situacao from food99_envio where tenant_id = $1 and tipo = $2 order by 1`, [casa.t, tipo],
    )).map((l) => `${l.app}:${l.situacao}`);
  const acoes = async (): Promise<string[]> => (await b.trilha(casa.t)).map((l) => l.acao);

  describe('a loja fechada', () => {
    beforeEach(async () => {
      b.falsos.aberta.ifood = false;
      b.falsos.pausas = [{ id: 'p1', descricao: 'Pausa', inicio: as('08:00').toISOString(), fim: as('23:00').toISOString() }];
    });

    it('um toque tira a pausa de lá, e "aberta" só com a leitura que confirma', async () => {
      expect(await olhar()).toEqual(['loja_fechada:ifood:aberto']);
      const { ids } = await linha('loja_fechada', gil);
      const r = await p.arrumar.arrumar(gil, loja, { ids }, as('11:12'));
      expect(r.resultado).toEqual({ como: 'feito', frase: 'Aberta. O iFood confirmou às 11:12.', acompanhar: [] });
      expect(r.quadro).toMatchObject({ linhas: [], faixa: null });
      expect(await casa.achado('loja_fechada', 'ifood')).toMatchObject({ situacao: 'resolvido', acao: null, acao_por: gil.colaboradorId, acao_por_nome: 'Gil' });
      expect((await b.trilha(casa.t, 'arrumou_no_aplicativo'))[0]).toMatchObject({ actor_id: gil.colaboradorId, detalhe: { assunto: 'loja_fechada', aplicativos: ['ifood'], acao: 'abrir' } });
      expect(await recusado(p.arrumar.arrumar(gil, loja, { ids }, as('11:13')))).toMatchObject({ status: 409, code: 'JA_ARRUMADO' });
    });

    it('o iFood demora a mostrar: a tela pergunta de novo sem pedir de novo, e passados 2 minutos diz que não abriu', async () => {
      await olhar();
      const { ids } = await linha('loja_fechada');
      const remover = p.orzuni.remover;
      p.orzuni.remover = async () => {
        b.falsos.chamadas.push('ifood:remover');
        b.falsos.pausas = [];
        return { ok: true };
      };
      const r = await p.arrumar.arrumar(ana, loja, { ids }, as('11:12'));
      p.orzuni.remover = remover;
      expect(r).toMatchObject({ resultado: { como: 'indo', acompanhar: ids } });
      expect(await p.arrumar.acompanhar(ana, loja, { ids }, as('11:13'))).toMatchObject({ resultado: { como: 'indo' }, quadro: null });
      b.falsos.aberta.ifood = true;
      expect((await p.arrumar.acompanhar(ana, loja, { ids }, as('11:14'))).resultado.frase).toBe('Aberta. O iFood confirmou às 11:14.');
      expect(b.falsos.chamadas.filter((x) => x === 'ifood:remover')).toHaveLength(1);

      b.falsos.aberta.ifood = false;
      await olhar('11:30');
      const outra = await linha('loja_fechada', ana, '11:31');
      p.orzuni.remover = async () => ({ ok: true });
      b.falsos.pausas = [{ id: 'p2', descricao: 'Pausa', inicio: as('08:00').toISOString(), fim: as('23:00').toISOString() }];
      await p.arrumar.arrumar(ana, loja, { ids: outra.ids }, as('11:32'));
      await b.q(`update aplicativo_achado set acao_em = acao_em - interval '3 minutes' where id = $1`, [outra.id]);
      const fim = (await p.arrumar.acompanhar(ana, loja, { ids: outra.ids }, as('11:35'))).resultado;
      expect(fim).toMatchObject({ como: 'nao_deu', acompanhar: [] });
      expect(fim.frase).toContain('O iFood ainda mostra a loja fechada.');
    });

    it('sem resposta, ou sem pausa para tirar, diz por quê, nada fica marcado, e dá para tentar de novo na hora', async () => {
      await olhar();
      const { ids } = await linha('loja_fechada');
      b.falsos.cai = new Set(['ifood:remover']);
      expect((await p.arrumar.arrumar(ana, loja, { ids }, as('11:12'))).resultado).toMatchObject({ como: 'nao_deu', frase: 'O iFood não respondeu agora. Tente de novo em instantes.' });
      expect(await casa.achado('loja_fechada', 'ifood')).toMatchObject({ situacao: 'aberto', acao: null });
      b.falsos.cai = new Set();
      b.falsos.pausas = [];
      expect((await p.arrumar.arrumar(ana, loja, { ids }, as('11:12'))).resultado.frase).toContain('O iFood não tem pausa para tirar.');
    });

    it('na 99 é a reabertura dela; a recusa não vira "feito"', async () => {
      b.falsos.aberta = { ifood: true, '99food': false };
      await olhar();
      const { ids } = await linha('loja_fechada');
      b.falsos.cai = new Set(['99:abrir']);
      expect((await p.arrumar.arrumar(ana, loja, { ids }, as('11:12'))).resultado.como).toBe('nao_deu');
      b.falsos.cai = new Set();
      expect((await p.arrumar.arrumar(ana, loja, { ids }, as('11:13'))).resultado).toMatchObject({ como: 'feito', frase: 'Aberta. A 99 confirmou às 11:13.' });
    });

    it('"só hoje" cala até amanhã, e "até eu dizer" não tem data: o gerente diz os dois, e "voltar a avisar" desfaz', async () => {
      await olhar();
      const l = await linha('loja_fechada', gil);
      expect(l.escolhas?.map((e) => [e.quando, e.titulo, !!e.pin])).toEqual([['hoje', 'Só hoje', false], ['ate_eu_dizer', 'Até eu dizer', false]]);
      expect((await linha('loja_fechada', ana)).escolhas?.map((e) => e.quando)).toEqual(['hoje', 'ate_eu_dizer', 'nunca']);
      expect((await p.escolhas.hojeNaoAbre(gil, loja, { id: l.id, quando: 'hoje' }, as('11:12'))).resultado.frase).toBe('Guardado. Hoje eu não pergunto mais.');
      expect(await olhar('12:30')).toEqual(['loja_fechada:ifood:proposito']);
      expect(await olhar('11:06', somarDias(DIA, 1))).toEqual(['loja_fechada:ifood:aberto']);

      const amanha = somarDias(DIA, 1);
      const r = await p.escolhas.hojeNaoAbre(gil, loja, { id: l.id, quando: 'ate_eu_dizer' }, as('11:12', amanha));
      expect(r.resultado.frase).toBe('Combinado. Por enquanto a loja não usa o iFood, e eu não pergunto mais.');
      expect(r.quadro).toMatchObject({ faixa: null, pedem: [], agora: [{ chip: { tom: 'neu', texto: 'iFood fechado por escolha' } }] });
      for (const dias of [2, 9, 40]) expect(await olhar('11:30', somarDias(DIA, dias))).toEqual(['loja_fechada:ifood:proposito']);
      expect(await casa.achado('loja_fechada', 'ifood')).toMatchObject({ quieto_ate: null, quieto_por: gil.colaboradorId, quieto_por_nome: 'Gil' });

      const volta = await p.escolhas.voltarAAvisar(gil, loja, { ids: [l.id] }, as('11:40', somarDias(DIA, 40)));
      expect(volta.resultado.frase).toBe('Combinado. Volto a avisar.');
      expect(await casa.vivos()).toEqual(['loja_fechada:ifood:aberto']);
      expect(await recusado(p.escolhas.voltarAAvisar(gil, loja, { ids: [l.id] }, as('11:41', somarDias(DIA, 40))))).toMatchObject({ status: 409, code: 'MUDOU' });
    });

    it('"nunca neste dia" muda o horário da loja, só naquele dia, e só com o PIN do presidente', async () => {
      await olhar();
      const { id } = await linha('loja_fechada');
      const nunca = (u: AuthUser, pin?: string) => p.escolhas.hojeNaoAbre(u, loja, { id, quando: 'nunca', ...(pin ? { pin } : {}) }, as('11:12'));
      const horarios = async () => (await b.q('select horarios from cardapio_config where unidade_id = $1', [loja]))[0].horarios as any[];
      expect((await recusado(nunca(gil, PIN))).status).toBe(403);
      expect(await recusado(nunca(ana))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
      expect(await recusado(nunca(ana, PIN_ERRADO))).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam: 4 } });
      expect(await horarios()).toEqual(SEMANA);

      const r = await nunca(ana, PIN);
      expect(r.resultado.frase).toMatch(/^Horário mudado\. Loja Centro não abre mais (às|aos) (segunda|terça|quarta|quinta|sexta|sábado|domingo)s\.$/);
      expect((await horarios()).filter((h) => h.ativo !== false).map((h) => h.dia).sort()).toEqual([0, 1, 2, 3, 4, 5, 6].filter((d) => d !== DIA_DA_SEMANA));
      expect((await casa.vivos()).filter((x) => x.startsWith('loja_fechada'))).toEqual([]);
      expect((await b.trilha(casa.t, 'mudou_horario_da_loja'))[0].detalhe).toMatchObject({ dias: [{ de: expect.any(String), para: expect.any(String) }] });
    });

    it('o horário que é de todas as lojas não muda por aqui; a retirada com horário próprio fecha junto', async () => {
      await abrirCasa({ lojas: ['Loja Norte', 'Loja Sul'], semana: null });
      const config = await inserir(b.q, 'cardapio_config', { tenant_id: casa.t, unidade_id: null, token: randomUUID(), horarios: SEMANA });
      await olhar();
      const { id } = await linha('loja_fechada');
      expect(await recusado(p.escolhas.hojeNaoAbre(ana, loja, { id, quando: 'nunca', pin: PIN }, as('11:12')))).toMatchObject({ status: 409, code: 'HORARIO_DA_REDE' });

      await b.q('update cardapio_config set unidade_id = $2, horario_unico = false, horarios_retirada = $3 where id = $1', [config, loja, JSON.stringify(SEMANA.map((h) => ({ ...h, abre: '10:00' })))]);
      await p.escolhas.hojeNaoAbre(ana, loja, { id, quando: 'nunca', pin: PIN }, as('11:12'));
      const [c] = await b.q('select horarios, horarios_retirada from cardapio_config where id = $1', [config]);
      const abre = (l: any[]) => l.some((h) => h.dia === DIA_DA_SEMANA && h.ativo !== false);
      expect([abre(c.horarios), abre(c.horarios_retirada)]).toEqual([false, false]);
      expect((await b.trilha(casa.t, 'mudou_horario_da_loja')).map((l) => l.detalhe.conjunto).sort()).toEqual(['entrega', 'retirada']);
    });
  });

  describe('o produto que não devia estar à venda, e o que devia', () => {
    it('pausar nos dois: vai pela fila de cada um, e só é "feito" quando os dois respondem', async () => {
      const [pudim] = await cadastrar({ nome: 'Pudim', codigo: '10', ifood: 12, na99: 12 });
      await casa.estoque(pudim, true);
      await casa.filasAndaram();
      b.falsos.cardapio = { ifood: { 10: { preco: 12 } }, '99food': { 10: { preco: 12 } } };
      expect(await olhar()).toEqual(['sem_estoque:99food:aberto', 'sem_estoque:ifood:aberto']);
      const { ids } = await linha('sem_estoque', gil);
      const r = await p.arrumar.arrumar(gil, loja, { ids }, as('11:12'));
      expect(r.resultado).toMatchObject({ como: 'indo', acompanhar: ids });
      expect(await fila('status_item')).toEqual(['99food:pendente', 'ifood:pendente']);
      expect(await p.arrumar.acompanhar(gil, loja, { ids }, as('11:12'))).toMatchObject({ resultado: { como: 'indo' }, quadro: null });
      await casa.filasAndaram();
      const fim = await p.arrumar.acompanhar(gil, loja, { ids }, as('11:13'));
      expect(fim).toMatchObject({ resultado: { como: 'feito', frase: 'Pausado no iFood e na 99.' }, quadro: { linhas: [] } });
      // O produto acabou, e não foi pausado à mão: quando voltar ao estoque, ele volta sozinho.
      expect((await b.q('select canais_pausados from produto where id = $1', [pudim]))[0].canais_pausados ?? []).toEqual([]);
    });

    it('dois toques juntos: uma vez só na fila, uma vez só na trilha', async () => {
      const [pudim] = await cadastrar({ nome: 'Pudim', codigo: '10', ifood: 12 });
      await casa.estoque(pudim, true);
      await casa.filasAndaram();
      b.falsos.cardapio.ifood = { 10: { preco: 12 } };
      await olhar();
      const { ids } = await linha('sem_estoque');
      const antes = await b.q('select marcado_em from orzuni_envio where tenant_id = $1 and tipo = $2', [casa.t, 'status_item']);
      expect(antes).toHaveLength(1);
      const juntos = await b.comTudoNaFila(b.vezDaLoja(loja), 3, () => [1, 2, 3].map((n) => p.arrumar.arrumar(n === 2 ? gil : ana, loja, { ids }, as('11:12'))));
      expect(juntos.map((x) => (x.status === 'fulfilled' ? (x.value as any).resultado.como : x.reason?.message))).toEqual(['indo', 'indo', 'indo']);
      expect(await acoes()).toEqual(['arrumou_no_aplicativo']);
      expect(await fila('status_item')).toEqual(['ifood:pendente']);
    });

    it('o aplicativo que recusa é dito pelo nome, e o que aceitou fica feito', async () => {
      const [pudim] = await cadastrar({ nome: 'Pudim', codigo: '10', ifood: 12, na99: 12 });
      await casa.estoque(pudim, true);
      await casa.filasAndaram();
      b.falsos.cardapio = { ifood: { 10: { preco: 12 } }, '99food': { 10: { preco: 12 } } };
      await olhar();
      const { ids } = await linha('sem_estoque');
      await p.arrumar.arrumar(ana, loja, { ids }, as('11:12'));
      await b.q(`update orzuni_envio set situacao = 'feito', resultado = 'aplicado', enviado_em = clock_timestamp() where tenant_id = $1 and situacao = 'pendente'`, [casa.t]);
      await b.q(`update food99_envio set situacao = 'feito', resultado = 'nao_encontrado', enviado_em = clock_timestamp() where tenant_id = $1 and situacao = 'pendente'`, [casa.t]);
      const { resultado } = await p.arrumar.acompanhar(ana, loja, { ids }, as('11:13'));
      expect(resultado.como).toBe('nao_deu');
      expect(resultado.frase).toMatch(/^Pausado no iFood\. .*99/);
      expect(await casa.vivos()).toEqual(['sem_estoque:99food:aberto']);
    });

    it('a pausa que não está ligada nesta empresa: nada entra na fila, e a tela diz isso', async () => {
      const [pudim] = await cadastrar({ nome: 'Pudim', codigo: '10', ifood: 12 });
      await casa.estoque(pudim, true);
      await casa.filasAndaram();
      b.falsos.cardapio.ifood = { 10: { preco: 12 } };
      await olhar();
      const { ids } = await linha('sem_estoque');
      await b.q(`update entitlement set ativo = false where tenant_id = $1 and modulo = 'ifood_pelo_orzuni'`, [casa.t]);
      const { resultado } = await p.arrumar.arrumar(ana, loja, { ids }, as('11:12'));
      expect(resultado).toMatchObject({ como: 'nao_deu', frase: 'A pausa de produto no iFood não está ligada no Regem desta empresa. Mude no aplicativo, ou fale com o suporte.' });
      expect(await casa.achado('sem_estoque', 'ifood')).toMatchObject({ situacao: 'aberto', acao: null });
    });

    it('religar nos três lugares; o totem que não respondeu diz que pega na próxima leitura', async () => {
      const [suco] = await cadastrar({ nome: 'Suco', codigo: '20', ifood: 9, na99: 9 });
      b.falsos.totem.add(loja);
      await casa.estoque(suco, true);
      await p.produto.pausaDoCanal(casa.t, suco, 'gogem', true, { id: ana.colaboradorId!, perfil: 'presidente' }, loja);
      await p.achados.rever(casa.t, loja, as('09:00'));
      await casa.estoque(suco, false);
      await casa.filasAndaram();
      b.falsos.cardapio = { ifood: { 20: { preco: 9, pausado: true } }, '99food': { 20: { preco: 9, pausado: true } } };
      expect(await olhar()).toEqual(['voltou:99food:aberto', 'voltou:gogem:aberto', 'voltou:ifood:aberto']);
      const l = await linha('voltou', gil);
      expect(l.onde).toEqual(['ifood', '99food', 'gogem']);
      await p.arrumar.arrumar(gil, loja, { ids: l.ids }, as('11:12'));
      expect((await b.q('select canais_pausados from produto where id = $1', [suco]))[0].canais_pausados ?? []).toEqual([]);
      expect(b.falsos.chamadas).toContain('totem:publicar');
      await casa.filasAndaram();
      expect((await p.arrumar.acompanhar(gil, loja, { ids: l.ids }, as('11:13'))).resultado).toMatchObject({ como: 'feito', frase: 'Religado no iFood, na 99 e no totem.' });
    });

    it('"deixar pausado" vale só hoje, e quem está na loja pode dizer', async () => {
      await cadastrar({ nome: 'Suco', codigo: '20', ifood: 9 });
      b.falsos.cardapio.ifood = { 20: { preco: 9, pausado: true } };
      await olhar();
      const { ids } = await linha('voltou', gil);
      expect(await recusado(p.escolhas.deProposito(gil, loja, { ids, prazo: 'sempre' }, as('11:12')))).toMatchObject({ status: 400, code: 'PRAZO_ERRADO' });
      expect((await p.escolhas.deProposito(gil, loja, { ids, prazo: 'hoje' }, as('11:12'))).resultado.frase).toBe('Combinado. Não pergunto mais hoje.');
      expect(await casa.vivos()).toEqual(['voltou:ifood:proposito']);
      await p.achados.rever(casa.t, loja, as('11:06', somarDias(DIA, 1)));
      expect(await casa.vivos()).toEqual(['voltou:ifood:aberto']);
    });

    it('o prato tirado de venda se pausa agora, e nenhum "religar" o alcança', async () => {
      const [prato] = await cadastrar({ nome: 'Prato', codigo: '10', ifood: 30, na99: 30 });
      await casa.estoque(prato, true, undefined, MOTIVO_FORA_DE_VENDA);
      await casa.filasAndaram();
      b.falsos.cardapio = { ifood: { 10: { preco: 30 } }, '99food': { 10: { preco: 30, pausado: true } } };
      expect(await olhar()).toEqual(['fora_de_venda:ifood:aberto']);
      const l = await linha('fora_de_venda', gil);
      expect(l.gaveta.botoes.map((x) => x.acao)).toEqual(['pausar']);
      await p.arrumar.arrumar(gil, loja, { ids: l.ids }, as('11:12'));
      expect(await fila('status_item')).toEqual(['99food:feito', 'ifood:pendente']);
      await casa.filasAndaram();
      expect((await p.arrumar.acompanhar(gil, loja, { ids: l.ids }, as('11:13'))).resultado.frase).toBe('Pausado no iFood.');
      expect((await b.q('select pausado, motivo from produto_pausa_estoque where produto_id = $1', [prato]))[0]).toEqual({ pausado: true, motivo: MOTIVO_FORA_DE_VENDA });
    });

    it('a TV é avisada, e só é "feito" quando ela lê o Regem', async () => {
      const [torta] = await cadastrar({ nome: 'Torta', codigo: '50' });
      await casa.estoque(torta, true);
      const [{ em }] = await b.q('select updated_at as em from produto_pausa_estoque where produto_id = $1', [torta]);
      const saiu = new Date(em).getTime();
      await casa.tv(loja, new Date(saiu - 5 * 60_000));
      const depois = (min: number) => new Date(saiu + min * 60_000);
      await p.achados.rever(casa.t, loja, depois(20));
      expect(await casa.vivos()).toEqual(['tv:regemboard:aberto']);
      const ids = [(await casa.achado('tv', 'regemboard')).id];
      expect((await p.arrumar.arrumar(gil, loja, { ids }, depois(21))).resultado).toMatchObject({ como: 'indo', frase: 'Avisei a TV. Esperando ela ler o Regem.' });
      expect(await b.q('select recurso from integracao_retrato_mudanca where tenant_id = $1 and unidade_id = $2', [casa.t, loja])).toContainEqual({ recurso: 'disponibilidade' });
      await casa.tv(loja, new Date(Date.now() + 5_000));
      expect((await p.arrumar.acompanhar(gil, loja, { ids }, depois(22))).resultado).toMatchObject({ como: 'feito', frase: 'A TV já mostra esgotado.' });
    });
  });

  describe('o preço, com a prévia e o PIN', () => {
    let id: string;
    beforeEach(async () => {
      await cadastrar({ nome: 'Parmegiana', codigo: '30', ifood: 46.9, na99: 46.9 });
      b.falsos.cardapio = { ifood: { 30: { preco: 46.9 } }, '99food': { 30: { preco: 44.9 } } };
      expect(await olhar()).toEqual(['preco:99food:aberto']);
      ({ id } = await linha('preco'));
    });
    const acertar = (o: object = {}, u: AuthUser = ana, hhmm = '11:12') => p.comPin.acertar(u, loja, { id, de: 4490, para: 4690, pin: PIN, ...o }, as(hhmm));

    it('a tela leva os dois preços; o que vai é o do cadastro, e o aplicativo é lido de novo depois', async () => {
      const l = await linha('preco');
      expect(l.visto).toEqual({ noRegem: 4690, noApp: 4490 });
      const r = await acertar();
      expect(r.resultado).toMatchObject({ como: 'indo', acompanhar: [id] });
      expect(await fila('preco_item')).toEqual(['99food:pendente', 'ifood:feito']);
      await casa.filasAndaram();
      await casa.passouUmTempo();
      b.falsos.cardapio['99food'] = { 30: { preco: 46.9 } };
      expect((await p.arrumar.acompanhar(ana, loja, { ids: [id] }, as('11:13'))).resultado).toMatchObject({ como: 'feito', frase: 'Acertado. Li de novo na 99, e está certo.' });
      const [t] = await b.trilha(casa.t, 'acertou_preco_no_aplicativo');
      expect(t.detalhe).toMatchObject({ assunto: 'preco', aplicativos: ['99food'], nome: 'Parmegiana' });
      expect(semSorteio(t.detalhe)).not.toMatch(/4490|4690|44[.,]9|46[.,]9/);
    });

    it('sem o PIN, com o PIN errado ou com quem não pode, nada sai do Regem, e cada erro conta uma tentativa', async () => {
      expect(await recusado(acertar({ pin: undefined }))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
      expect(await recusado(acertar({ pin: '12' }))).toMatchObject({ status: 400, code: 'PIN_FORMATO' });
      expect((await recusado(acertar({}, gil))).status).toBe(403);
      for (const restam of [4, 3, 2, 1]) expect(await recusado(acertar({ pin: PIN_ERRADO }))).toMatchObject({ status: 403, code: 'PIN_ERRADO', details: { restam } });
      expect(await recusado(acertar({ pin: PIN_ERRADO }))).toMatchObject({ status: 403, code: 'PIN_BLOQUEADO' });
      // Bloqueado, nem o PIN certo passa.
      expect(['PIN_BLOQUEADO', 'PIN_TRAVADO']).toContain((await recusado(acertar())).code);
      expect(await fila('preco_item')).toEqual(['99food:feito', 'ifood:feito']);
      expect(await casa.achado('preco', '99food')).toMatchObject({ situacao: 'aberto', acao: null });
      expect((await acoes()).every((a) => a === 'aplicativos_pin_errado')).toBe(true);
    });

    it('o PIN certo depois de um erro devolve as tentativas dele, e o PIN nunca é gravado', async () => {
      await recusado(acertar({ pin: PIN_ERRADO }));
      await acertar();
      expect(await b.q('select alvo, erros from aplicativo_pin where tenant_id = $1', [casa.t])).toEqual([{ alvo: 'preco', erros: 1 }]);
      const tudo = semSorteio([await b.trilha(casa.t), await b.q('select * from aplicativo_pin where tenant_id = $1', [casa.t]), await b.q('select * from aplicativo_achado where tenant_id = $1', [casa.t])]);
      expect(tudo).not.toContain(PIN);
      expect(tudo).not.toContain(PIN_ERRADO);
    });

    it('o preço que mudou enquanto a pessoa olhava pede outra olhada, sem gastar o PIN', async () => {
      expect(await recusado(acertar({ de: 4390, pin: PIN_ERRADO }))).toMatchObject({ status: 409, code: 'MUDOU', details: { noApp: 4490, noRegem: 4690 } });
      expect(await b.q('select 1 from aplicativo_pin where tenant_id = $1', [casa.t])).toEqual([]);
    });

    it('"pedir ao presidente" é do gerente: só com quem receba, uma vez só, e nada muda no aplicativo', async () => {
      const pedir = (u: AuthUser = gil, hhmm = '11:12') => p.escolhas.pedir(u, loja, { ids: [id] }, as(hhmm));
      const gaveta = async (u: AuthUser) => (await linha('preco', u, '11:14')).gaveta;
      expect((await gaveta(gil)).botoes).toEqual([]);
      expect(await recusado(pedir())).toMatchObject({ status: 409, code: 'PRESIDENTE_NAO_RECEBE', message: 'O presidente não recebe este aviso pelo Mister agora. Fale com ele.' });
      b.falsos.presidenteRecebe = true;
      expect((await gaveta(gil)).botoes).toEqual([{ acao: 'pedir', rotulo: 'Pedir ao presidente', principal: true }]);
      expect((await gaveta(ana)).botoes.map((x) => x.acao)).toEqual(['acertar_preco', 'de_proposito']);
      expect(await recusado(pedir(ana))).toMatchObject({ status: 409, code: 'VOCE_ACERTA' });

      b.falsos.chamadas = [];
      const juntos = await Promise.all([pedir(), pedir()]);
      expect(juntos.map((r) => r.resultado.frase).sort()).toEqual(['O pedido já está com o presidente.', 'Pedido feito. O presidente recebe pelo Mister, com a prévia.']);
      expect(semSorteio(juntos[0])).not.toMatch(/R\$|4490|4690/);
      expect([await gaveta(gil), await gaveta(ana)].map((g) => g.partes[0].pares!.at(-1))).toEqual([['Quem pediu', 'Você, às 11:12'], ['Quem pediu', 'Gil, às 11:12']]);
      expect((await gaveta(gil)).botoes).toEqual([]);
      expect([b.falsos.chamadas, (await b.trilha(casa.t, 'pediu_ao_presidente')).length, await fila('preco_item')]).toEqual([[], 1, ['99food:feito', 'ifood:feito']]);

      // Sem resposta por uma semana, dá para pedir de novo; de manhã cedo, a frase diz a hora em que ele recebe.
      await b.q(`update aplicativo_achado set pedido_em = pedido_em - interval '8 days' where id = $1`, [id]);
      expect((await gaveta(gil)).botoes.map((x) => x.acao)).toEqual(['pedir']);
      expect((await pedir(gil, '08:30')).resultado.frase).toBe('Pedido feito. O presidente recebe pelo Mister a partir das 9h, com a prévia.');
      // Calado e aberto de novo, começa sem pedido.
      await p.escolhas.deProposito(ana, loja, { ids: [id], prazo: 'sempre' }, as('11:15'));
      await p.escolhas.voltarAAvisar(ana, loja, { ids: [id] }, as('11:16'));
      expect(await casa.achado('preco', '99food')).toMatchObject({ situacao: 'aberto', pedido_em: null, pedido_por: null, pedido_por_nome: null });
      b.falsos.aberta.ifood = false;
      await olhar('11:17');
      expect(await recusado(p.escolhas.pedir(gil, loja, { ids: [(await linha('loja_fechada', gil, '11:18')).id] }, as('11:18')))).toMatchObject({ status: 400, code: 'NAO_SE_ARRUMA_AQUI' });
    });

    it('"é de propósito" por 30 dias ou sempre, só do presidente; "voltar a avisar" traz de novo', async () => {
      expect((await recusado(p.escolhas.deProposito(gil, loja, { ids: [id], prazo: 'sempre' }, as('11:12')))).status).toBe(403);
      expect(await recusado(p.escolhas.deProposito(ana, loja, { ids: [id], prazo: 'hoje' }, as('11:12')))).toMatchObject({ status: 400, code: 'PRAZO_ERRADO' });
      const r = await p.escolhas.deProposito(ana, loja, { ids: [id], prazo: '30dias' }, as('11:12'));
      expect(r.resultado.frase).toBe('Guardado. Fica em "De propósito".');
      expect(r.quadro?.linhas.map((l) => l.nivel)).toEqual(['quieto']);
      const [guardado] = await b.q('select ate::text as ate from conferencia_app_ignorado where unidade_id = $1', [loja]);
      expect(guardado.ate).toBe(somarDias(DIA, 29));
      expect((await recusado(p.escolhas.voltarAAvisar(gil, loja, { ids: [id] }, as('11:13')))).status).toBe(403);
      await p.escolhas.voltarAAvisar(ana, loja, { ids: [id] }, as('11:13'));
      expect(await casa.vivos()).toEqual(['preco:99food:aberto']);
      expect(await b.q('select 1 from conferencia_app_ignorado where unidade_id = $1', [loja])).toEqual([]);
    });
  });

  describe('a foto', () => {
    const NOVA = () => `https://midia.exemplo.dev/storage/v1/object/public/fotos/${casa.t}/${randomUUID()}.jpg`;
    const QUADRADA = 'data:image/jpeg;base64,/9j/4AAQ';
    let pernil: string;
    let ids: string[];
    beforeEach(async () => {
      [pernil] = await cadastrar({ nome: 'Pernil', codigo: '40', ifood: 25, na99: 25 });
      for (let i = 1; i <= 8; i++) await casa.venda(loja, as('20:00', somarDias(DIA, -i)), 'ifood', [{ produto: pernil, quantidade: 5, preco: 25 }]);
      b.falsos.cardapio = { ifood: { 40: { preco: 25 } }, '99food': { 40: { preco: 25 } } };
      await p.leitura.contarVendas(casa.t, loja, as('11:05'));
      expect(await olhar()).toEqual(['foto:99food:aberto', 'foto:ifood:aberto']);
      ({ ids } = await linha('foto'));
    });
    const por = (o: object = {}, u: AuthUser = ana) => p.comPin.foto(u, loja, { ids, temFoto: false, imagemRef: NOVA(), quadrada: QUADRADA, pin: PIN, ...o }, as('11:12'));
    const noCadastro = async () => (await b.q('select imagem_ref from produto where id = $1', [pernil]))[0].imagem_ref;

    it('entra no cadastro e vai aos dois: o iFood na hora, com a cópia quadrada, e a 99 pela fila', async () => {
      const imagemRef = NOVA();
      const r = await por({ imagemRef });
      expect(r.resultado).toMatchObject({ como: 'indo', acompanhar: ids });
      expect(await noCadastro()).toBe(imagemRef);
      expect(b.falsos.chamadas.filter((x) => x.startsWith('ifood:foto'))).toEqual(['ifood:foto:quadrada']);
      expect(await fila('cadastro_item')).toEqual(expect.arrayContaining(['99food:pendente']));
      await casa.filasAndaram();
      expect((await p.arrumar.acompanhar(ana, loja, { ids }, as('11:13'))).resultado).toMatchObject({ como: 'feito', frase: 'Foto mandada. O iFood e a 99 podem levar algumas horas para mostrar.' });
      expect((await b.trilha(casa.t, 'pos_foto_nos_aplicativos'))[0].detalhe).toMatchObject({ fotoNova: true, aplicativos: ['ifood', '99food'] });
    });

    it('o iFood recusa: a foto fica no Regem, a 99 segue, e a tela diz as duas coisas', async () => {
      b.falsos.fotoRecusada = 'A foto é pequena demais para o iFood.';
      const r = await por();
      expect(r.resultado).toEqual({ como: 'nao_deu', frase: 'A foto já está no Regem e no cardápio digital. A foto é pequena demais para o iFood. Mandado. Esperando a resposta da 99.', acompanhar: [] });
      expect((await b.trilha(casa.t, 'pos_foto_nos_aplicativos'))[0].detalhe.naoFoi).toEqual(['A foto é pequena demais para o iFood.']);
      await casa.filasAndaram();
      // Só o iFood segue na lista, e já dá para tentar de novo, com a foto que ficou no cadastro.
      b.falsos.fotoRecusada = null;
      const l = await linha('foto', ana, '11:14');
      expect([l.onde, l.visto]).toEqual([['ifood'], { temFoto: true }]);
      const so = await p.comPin.foto(ana, loja, { ids: l.ids, temFoto: true, pin: PIN }, as('11:20'));
      expect(so.resultado).toMatchObject({ como: 'feito', frase: 'Foto mandada. O iFood pode levar algumas horas para mostrar.' });
      expect(b.falsos.chamadas.filter((x) => x.startsWith('ifood:foto'))).toEqual(['ifood:foto:quadrada', 'ifood:foto']);
    });

    it('nenhum aceitou, e a foto já é do cadastro: a tela conta isso antes do motivo', async () => {
      b.falsos.fotoRecusada = 'A foto é pequena demais para o iFood.';
      const { resultado } = await p.comPin.foto(ana, loja, { ids: [(await casa.achado('foto', 'ifood')).id], temFoto: false, imagemRef: NOVA(), pin: PIN }, as('11:12'));
      expect(resultado.frase).toBe('A foto já está no Regem e no cardápio digital. A foto é pequena demais para o iFood.');
    });

    it('a foto de fora, a de outra empresa e a que falta não entram; o que mudou no meio pede outra olhada', async () => {
      const deFora = ['https://outro-lugar.com/foto.jpg', NOVA().replace(casa.t, randomUUID()), `${NOVA()}?x=1`, NOVA().replace('https:', 'http:'), NOVA().replace('.jpg', '.svg')];
      for (const imagemRef of deFora) expect(await recusado(por({ imagemRef }))).toMatchObject({ status: 400, code: 'FOTO_DE_FORA' });
      expect(await recusado(por({ imagemRef: undefined }))).toMatchObject({ status: 400, code: 'FALTA_A_FOTO' });
      expect(await recusado(por({ temFoto: true }))).toMatchObject({ status: 409, code: 'MUDOU' });
      expect((await recusado(por({}, gil))).status).toBe(403);
      expect(await recusado(por({ pin: PIN_ERRADO }))).toMatchObject({ code: 'PIN_ERRADO' });
      expect(await noCadastro()).toBeNull();
      expect(b.falsos.chamadas.filter((x) => x.startsWith('ifood:foto'))).toEqual([]);
    });
  });

  describe('o que só se muda no Portal', () => {
    it('"já mudei" lê o horário na hora: certo, a linha fecha; ainda antigo, ela espera a próxima leitura; sem resposta, também', async () => {
      const errado = turnosDoIfood(SEMANA.map((h) => (h.dia === 0 ? { ...h, abre: '09:00' } : h)));
      b.falsos.turnos = errado;
      await olhar();
      const l = await linha('horario', gil);
      expect(l).toMatchObject({ nivel: 'portal', comoConfiro: 'Eu leio o horário no iFood na hora, e digo se já está certo.' });
      const jaMudei = (hhmm: string, em = DIA) => p.escolhas.jaMudei(gil, loja, { id: l.id, em }, as(hhmm));
      expect(await recusado(jaMudei('11:12', somarDias(DIA, 1)))).toMatchObject({ status: 400, code: 'DATA_ERRADA' });
      expect(await recusado(jaMudei('11:12', `${DIA.slice(0, 5)}02-30`))).toMatchObject({ status: 400, code: 'DATA_ERRADA' });
      expect((await jaMudei('11:12')).resultado.frase).toBe('Anotado. Olhei agora, e o iFood ainda mostra o horário antigo. Confiro de novo na próxima leitura.');
      expect(await casa.vivos()).toEqual(['horario:ifood:mudei']);
      expect((await p.quadro.ler(ana, loja, as('11:13'))).linhas).toEqual([]);
      // Na leitura seguinte ele segue antigo: a linha volta a pedir alguém.
      expect(await olhar('12:30')).toEqual(['horario:ifood:aberto']);
      b.falsos.cai = new Set(['ifood:horario']);
      expect((await jaMudei('12:40')).resultado.frase).toBe('Anotado. Não consegui ler o horário no iFood agora. Confiro na próxima leitura.');
      b.falsos.cai = new Set();
      expect(await olhar('13:30')).toEqual(['horario:ifood:aberto']);
      b.falsos.turnos = turnosDoIfood(SEMANA);
      expect((await jaMudei('13:40')).resultado.frase).toBe('Conferi agora no iFood, e está certo.');
      expect(await casa.vivos()).toEqual([]);
    });

    it('o feriado não se lê: a tela diz quando dá para conferir', async () => {
      await inserir(b.q, 'horario_especial', { tenant_id: casa.t, unidade_id: loja, data: somarDias(DIA, 3), nome: 'Aniversário da cidade', funcionamento: 'horario', abre: '11:00', fecha: '16:00', conjunto: 'todos', pausar_canais: false });
      await olhar();
      const l = await linha('feriado', gil);
      const frase = 'O iFood não deixa eu ler o horário de feriado. No dia, às 16:05, confiro se a loja fechou.';
      expect(l.comoConfiro).toBe(frase);
      expect((await p.escolhas.jaMudei(gil, loja, { id: l.id, em: DIA }, as('11:12'))).resultado.frase).toBe(`Anotado. ${frase}`);
      expect(await casa.vivos()).toEqual(['feriado:ifood:mudei']);
    });
  });

  describe('a loja inteira', () => {
    const pausar = (o: object = {}, u: AuthUser = ana, hhmm = '12:00') => p.pausa.pausar(u, loja, { aplicativos: ['ifood', '99food'], motivo: 'pedidos', tempo: 'ate_fechar', pin: PIN, ...o }, as(hhmm));
    const pausas = async () => (await b.q('select canal, ate from pausa_canal where tenant_id = $1 and ate is not null order by canal', [casa.t])).map((l) => `${l.canal}:${new Date(l.ate).toISOString()}`);

    it('pausar pede o PIN do presidente, usa a pausa de sempre, e ela não vira achado; reabrir é um toque, de quem estiver na loja', async () => {
      expect((await recusado(pausar({}, gil))).status).toBe(403);
      expect(await recusado(pausar({ pin: undefined }))).toMatchObject({ status: 400, code: 'FALTA_PIN' });
      expect(await recusado(pausar({ pin: PIN_ERRADO }))).toMatchObject({ code: 'PIN_ERRADO' });
      expect(await pausas()).toEqual([]);

      const antes = await p.quadro.ler(ana, loja, as('11:59'));
      expect(antes.pausa).toMatchObject({ lojaId: loja, pausaveis: [{ aplicativo: 'ifood', nome: 'iFood' }, { aplicativo: '99food', nome: '99' }], pausados: [], fecha: '23:00' });
      expect((await p.quadro.ler(gil, loja, as('11:59'))).pausa?.pausaveis).toEqual([]);

      const r = await pausar();
      expect(r.resultado.frase).toBe('Pausa pedida no iFood e na 99, até 23:00. Aqui aparece quando cada um confirmar.');
      expect(r.quadro?.pausa?.pausados.map((x) => [x.aplicativo, x.situacao])).toEqual([['ifood', 'pedida'], ['99food', 'pedida']]);
      expect((await pausas()).map((x) => x.split(':')[0])).toEqual(['food99', 'ifood']);
      expect((await acoes()).filter((a) => a === 'pausou_canal')).toHaveLength(2);
      b.falsos.aberta = { ifood: false, '99food': false };
      expect(await olhar('12:10')).toEqual([]);

      const reabrir = (aplicativo: string) => p.pausa.reabrir(gil, loja, { aplicativo }, as('12:20'));
      expect((await reabrir('ifood')).resultado.frase).toBe('Pedi para reabrir no iFood. Leva alguns minutos para aparecer lá.');
      expect((await reabrir('ifood')).resultado.frase).toBe('Não há mais pausa do Regem no iFood.');
      expect((await acoes()).filter((a) => a === 'reabriu_canal')).toHaveLength(1);
    });

    it('por 30 minutos, num aplicativo só; o que impede é dito antes do PIN', async () => {
      const r = await pausar({ aplicativos: ['99food'], tempo: '30min' });
      expect(r.resultado.frase).toBe('Pausa pedida na 99, até 12:30. Aqui aparece quando a 99 confirmar.');
      expect(await pausas()).toEqual([`food99:${as('12:30').toISOString()}`]);
      expect(await recusado(pausar({ pin: PIN_ERRADO }, ana, '09:00'))).toMatchObject({ status: 409, code: 'FORA_DO_HORARIO' });
      expect(await recusado(pausar({ motivo: 'outro', pin: PIN_ERRADO }))).toMatchObject({ status: 400, code: 'FALTA_O_MOTIVO' });
      await abrirCasa({ na99: false });
      expect(await recusado(pausar({ pin: PIN_ERRADO }))).toMatchObject({ status: 409, code: 'NAO_ESTA_LIGADO' });
      expect(await b.q('select 1 from aplicativo_pin where tenant_id = $1', [casa.t])).toEqual([]);
    });
  });

  describe('quem vê o quê', () => {
    it('o gerente só alcança a loja dele, e não recebe valor em reais em lugar nenhum', async () => {
      await abrirCasa({ lojas: ['Loja Norte', 'Loja Sul'] });
      const [norte, sul] = casa.lojas;
      const daSul = await casa.pessoa('Bia', 'gerente', { unidade: sul });
      const [suco, lanche] = await cadastrar({ nome: 'Suco', codigo: '20', ifood: 9 }, { nome: 'Lanche', codigo: '30', ifood: 42 });
      for (let i = 1; i <= 21; i++) await casa.venda(norte, as('12:00', somarDias(DIA, -i)), 'ifood', [{ produto: suco, quantidade: 3, preco: 9 }, { produto: lanche, quantidade: 3, preco: 42 }]);
      await p.leitura.contarVendas(casa.t, norte, as('11:00'));
      b.falsos.cardapio.ifood = { 20: { preco: 9, pausado: true }, 30: { preco: 37 } };
      b.falsos.aberta.ifood = false;
      expect(await olhar()).toEqual(['foto:ifood:aberto', 'foto:ifood:aberto', 'loja_fechada:ifood:aberto', 'preco:ifood:aberto', 'voltou:ifood:aberto']);

      const daAna = JSON.stringify(await p.quadro.ler(ana, norte, as('11:07')));
      expect(daAna.match(/R\$/g)!.length).toBeGreaterThan(5);
      const doGil = await p.quadro.ler(gil, norte, as('11:07'));
      const cru = JSON.stringify(doGil);
      expect(semSorteio(cru)).not.toMatch(/R\$|\b\d+,\d{2}\b|4200|3700|noRegem|noApp|centavos/);
      expect(doGil.linhas.find((l) => l.assunto === 'preco')).toMatchObject({ peso: { texto: 'Com o presidente', escondido: true }, gaveta: { botoes: [] }, visto: {} });

      const [{ id }] = await b.q(`select id::text as id from aplicativo_achado where unidade_id = $1 and assunto = 'loja_fechada'`, [norte]);
      // A loja de quem não é presidente é a do acesso dele (`@UnidadeAtual()`); sem nenhuma, nada se lê.
      expect((await p.quadro.ler(daSul, sul, as('11:07'))).agora.map((l) => l.nome)).toEqual(['Loja Sul']);
      expect(await recusado(p.quadro.ler(daSul, null, as('11:07')))).toMatchObject({ status: 403, code: 'SEM_LOJA' });
      expect(await recusado(p.arrumar.arrumar(daSul, sul, { ids: [id] }, as('11:08')))).toMatchObject({ status: 404, code: 'ACHADO_NAO_ENCONTRADO' });
      expect((await recusado(p.escolhas.hojeNaoAbre(daSul, sul, { id, quando: 'hoje' }, as('11:08')))).status).toBe(404);
      const deFora = await b.novaEmpresa();
      expect((await recusado(p.arrumar.arrumar(await deFora.pessoa('Leo', 'presidente'), null, { ids: [id] }, as('11:08')))).status).toBe(404);
      expect(await casa.achado('loja_fechada', 'ifood', norte)).toMatchObject({ situacao: 'aberto', acao: null });
    });

    it('linhas diferentes não se arrumam juntas, e o que pede PIN não sai com um toque', async () => {
      await cadastrar({ nome: 'Suco', codigo: '20', ifood: 9 }, { nome: 'Lanche', codigo: '30', ifood: 42 });
      b.falsos.cardapio.ifood = { 20: { preco: 9, pausado: true }, 30: { preco: 37 } };
      await olhar();
      const [suco, lanche] = [await linha('voltou'), await linha('preco')];
      expect(await recusado(p.arrumar.arrumar(ana, loja, { ids: [suco.id, lanche.id] }, as('11:08')))).toMatchObject({ status: 400, code: 'UMA_DE_CADA_VEZ' });
      expect(await recusado(p.arrumar.arrumar(ana, loja, { ids: [lanche.id] }, as('11:08')))).toMatchObject({ status: 400, code: 'NAO_E_DE_UM_TOQUE' });
      expect(await recusado(p.arrumar.arrumar(ana, loja, { ids: [suco.id], pin: PIN }, as('11:08')))).toMatchObject({ status: 400 });
      expect(await fila('status_item')).toEqual([]);
    });
  });

  describe('os ajustes', () => {
    it('os de fábrica; cada um que muda vale na volta seguinte, e o que é igual não vai à trilha', async () => {
      const deFabrica = { lojaFechada: true, semEstoque: true, voltou: true, limitePreco: 0, horario: true, fotoVende: 30, contestarDe: 0, contestarLembrar: 1, contestarAcordo: true };
      expect(await p.ajustes.ler(ana)).toEqual({ valores: deFabrica, deFabrica });
      await cadastrar({ nome: 'Suco', codigo: '20', ifood: 9 }, { nome: 'Lanche', codigo: '30', ifood: 42 }, { nome: 'Pizza', codigo: '40', ifood: 50 });
      b.falsos.cardapio.ifood = { 20: { preco: 9, pausado: true }, 30: { preco: 41.5 }, 40: { preco: 45 } };
      expect(await olhar()).toEqual(['preco:ifood:aberto', 'preco:ifood:aberto', 'voltou:ifood:aberto']);

      const r = await p.ajustes.salvar(ana, { voltou: false, limitePreco: 100 });
      expect(r).toEqual({ valores: { ...deFabrica, voltou: false, limitePreco: 100 }, deFabrica });
      await casa.passouUmTempo();
      expect(await olhar('11:20')).toEqual(['preco:ifood:aberto']);

      // O que não veio fica como estava, e o igual não é mudança.
      await p.ajustes.salvar(ana, { fotoVende: 0 });
      await p.ajustes.salvar(ana, { fotoVende: 0, voltou: false });
      expect((await p.ajustes.ler(ana)).valores).toEqual({ ...deFabrica, voltou: false, limitePreco: 100, fotoVende: 0 });
      expect((await b.trilha(casa.t, 'mudou_ajustes_dos_aplicativos')).map((l) => l.detalhe)).toEqual([
        { de: { voltou: true, limitePreco: 0 }, para: { voltou: false, limitePreco: 100 } }, { de: { fotoVende: 30 }, para: { fotoVende: 0 } },
      ]);
    });

    it('são do presidente, e o valor de fora do que a tela oferece não entra', async () => {
      expect(await recusado(p.ajustes.ler(gil))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      expect(await recusado(p.ajustes.salvar(gil, { voltou: false }))).toMatchObject({ status: 403, code: 'SO_PRESIDENTE' });
      for (const corpo of [{}, { voltou: 'false' }, { limitePreco: 50 }, { limitePreco: '100' }, { fotoVende: null }, { fotoVende: 45 }, { contestarDe: 1000 }, { contestarLembrar: 0 }, { contestarAcordo: 1 }, { avisarNaHora: true }, null])
        expect([corpo, (await recusado(p.ajustes.salvar(ana, corpo))).status]).toEqual([corpo, 400]);
      expect(await b.q('select 1 from aplicativo_ajuste where tenant_id = $1', [casa.t])).toEqual([]);
    });
  });

  describe('a tela', () => {
    it('o aplicativo que não respondeu: a tela mostra o que tinha, com a hora dele, e nada muda sozinho', async () => {
      b.falsos.aberta.ifood = false;
      await olhar('11:06');
      b.falsos.cai = new Set(['ifood:loja', 'ifood:cardapio', 'ifood:horario']);
      const q = await p.quadro.reler(ana, loja, as('11:20'));
      expect(q.avisos).toEqual([expect.stringMatching(/^O iFood não respondeu agora\. O que está na tela é /)]);
      expect(q.linhas.map((l) => l.assunto)).toEqual(['loja_fechada']);
      expect(q.tudoCerto).toBe(false);
      b.falsos.cai = new Set();
      b.falsos.aberta.ifood = true;
      await casa.passouUmTempo();
      const certa = await p.quadro.reler(ana, loja, as('11:30'));
      expect([certa.tudoCerto, certa.avisos, certa.linhas]).toEqual([true, [], []]);
      expect(certa.agora).toMatchObject([{ nome: 'Loja Centro', chip: { tom: 'ok', texto: 'Tudo aberto' } }]);
    });

    it('abrir a tela não chama aplicativo nenhum', async () => {
      await olhar();
      b.falsos.chamadas.length = 0;
      await p.quadro.ler(ana, null, as('11:30'));
      expect(b.falsos.chamadas).toEqual([]);
    });

    it('a empresa sem iFood e sem 99: não há o que conferir', async () => {
      await abrirCasa({ na99: false });
      await b.q('update orzuni_ligacao set revogada_em = now() where tenant_id = $1', [casa.t]);
      const q = await p.quadro.reler(ana, loja, as('11:30'));
      expect([q.nenhumAplicativo, q.tudoCerto, q.linhas]).toEqual([true, false, []]);
    });
  });
});
