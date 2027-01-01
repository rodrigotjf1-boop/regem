import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { A_DO_SOZINHO, BancoDaFoto, onde, recusaDe, SO_O_RELOGIO, URL_PG, AGORA, type QuemMexe } from './banco-da-foto.teste-spec';
import { AVISO_A_EQUIPE } from './ligar-o-caixa.service';
import { naLoja, OCaixa, type TurnoDoTeste } from './o-caixa.teste-spec';
import { CONTRATO, FAROL_DO_TESTE, grandeDemais, naResposta, oBalcaoDesenhado, problema, umaCamera } from './o-farol.teste-spec';
import { DESISTE_DEPOIS } from './recortes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECORTE DO BALCÃO E AS CÂMERAS (fase OL3, mig 667), pelas portas de verdade e com o Farol de mentira do contrato: o que precisa estar em ordem antes
// de pedir, quem vê, o que acontece quando o Farol falha, o relógio do gravador, os dois toques, o prazo e a cópia que fica lá. No fim de cada prova, o
// que o Regem mandou tem de caber no contrato.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('recortes-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const SABADO = '2027-07-10';
const MINUTO = 60_000;
const DIA = 86_400_000;
const AMBIENTE = { CAIXA_CONFERIDO: '1', SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64'), ...FAROL_DO_TESTE };

descrever('o recorte do balcão (Postgres)', () => {
  const banco = new BancoDaFoto();
  const tela = new OCaixa(banco);
  const { T, T2 } = banco;
  const antes = Object.fromEntries(Object.keys(AMBIENTE).map((k) => [k, process.env[k]]));
  let quem: QuemMexe;
  let caixa2: string;
  let turno: TurnoDoTeste;

  beforeAll(async () => {
    await banco.montar();
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await banco.desmontar();
  });
  beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
    Object.assign(process.env, AMBIENTE);
    await banco.limpar();
    tela.limpar();
    quem = await banco.quemMexe();
    tela.noCaixa = quem.cozinheira.colaboradorId;
    caixa2 = await tela.terminal(banco.centro, 'Caixa 2');
  });
  afterEach(() => expect(tela.farol.foraDoContrato).toEqual([]));

  const p = () => quem.presidente;
  /** O turno de sábado com quatro cancelamentos sem explicação, às 23:04, 23:11, 23:19 e 23:46. */
  const umCaso = async (): Promise<any> => {
    turno = await tela.turno(banco.centro, caixa2, SABADO);
    await tela.historia(turno, [1, 1, 1, 1]);
    for (const [i, hora] of ['23:04', '23:11', '23:19', '23:46'].entries()) await tela.semMotivo(turno, hora, { itens: [`Prato ${i}`], numero: 212 + i });
    await tela.volta();
    return tela.caso(p(), (await tela.doTurno(turno)).id);
  };
  const tudoPronto = async (): Promise<any> => {
    await tela.prontoParaORecorte(quem, banco.centro);
    return umCaso();
  };
  const daLinha = (c: any, hora = '23:11'): string => c.faltam.find((l: any) => l.hora === hora).id;
  /** Pede, e espera chegar. */
  const chegou = async (c: any, hora = '23:11'): Promise<any> => {
    await tela.pedir(p(), c.id, daLinha(c, hora));
    return tela.recorte(p(), c.id, daLinha(c, hora));
  };
  /** O que a casa precisa ter antes de qualquer pedido, e como cada coisa se perde. */
  const TUDO: [string, () => Promise<unknown>, string][] = [
    ['a conferência desligada', () => banco.q('update camera_foto_ajuste set caixa_ligado = false where tenant_id = $1', [T]), 'desligada'],
    ['a equipe sem confirmar o aviso', () => banco.q('delete from ciencia where tenant_id = $1 and colaborador_id = $2', [T, quem.supervisora.colaboradorId]), 'ciencia'],
    ['o aviso que não fala da câmera', () => banco.q(`update documento_controlado set conteudo = '{"texto":"Esta conferência não usa imagem de câmera."}' where tenant_id = $1`, [T]), 'aviso'],
    ['sem o relatório de impacto', () => banco.q('update camera_foto_ajuste set impacto_ref = null where tenant_id = $1', [T]), 'impacto'],
    ['sem a placa no caixa', () => banco.q(`update dados_camera_placa set lugar = 'entrada' where tenant_id = $1`, [T]), 'placa'],
    ['a placa que saiu da parede', () => banco.q(`update dados_camera_placa set saiu_em = now() where tenant_id = $1`, [T]), 'placa'],
    ['sem a chave da nuvem', async () => void delete process.env.SEGREDOS_CHAVE, 'sem_chave'],
    ['a loja fora do Farol', () => banco.q(`update integracao_token_loja set revogado_em = now() where tenant_id = $1`, [T]), 'farol'],
    ['o Farol sem configuração', async () => void delete process.env.FAROL_RECORTE_TOKEN, 'farol'],
  ];

  describe('pedir e ver', () => {
    it('a hora do cancelamento vai ao Farol, a imagem volta, fica cifrada aqui e sai de lá', async () => {
      await tela.respondeu(banco.centro, 30);
      const c = await tudoPronto();
      expect(c.imagens).toEqual({ falta: [], prontos: 0, sozinhos: 0, apaga: null, noGravador: { ficaAte: '09/08', jaSaiu: false, semGravacao: false }, abriu: null });
      expect(c.faltam.map((l: any) => l.recorte)).toEqual(Array(4).fill({ situacao: 'nenhum', semImagem: false }));

      const esperando = await tela.pedir(p(), c.id, daLinha(c));
      expect(esperando).toMatchObject({ situacao: 'pedido', imagem: null, frase: null, hora: '23:11' });
      expect(tela.farol.pedidos()).toEqual([expect.objectContaining({ corpo: { loja_regem_id: banco.centro.id, caixa: 'Caixa 2', hora: new Date(naLoja(SABADO, '23:11')).toISOString() } })]);

      const veio = await tela.recorte(p(), c.id, daLinha(c));
      expect(veio).toEqual({
        situacao: 'pronto', motivo: null, frase: null, deNovo: false, hora: '23:11', imagem: { largura: 640, altura: 360 }, apagaEm: '08/10',
        gravador: { camera: 'câmera 2 (Balcão)', quando: 'Sábado, 10/07', das: '23:17', ate: '23:19', ficaAte: '09/08', jaSaiu: false, guarda: '30 dias', medido: false, semGravacao: false },
        relogio: { situacao: 'errado', minutos: 7, adiantado: true, diz: '7 minutos adiantado' },
      });
      // Guardada aqui, a cópia de lá é apagada na mesma hora.
      expect(tela.farol.pedidos('DELETE')).toHaveLength(1);
      expect(tela.farol.guardados()).toBe(0);
      const [g] = await tela.osRecortes();
      expect(g).toMatchObject({ situacao: 'pronto', no_farol: false, tentativa: 1, mime: 'image/png', camera: 'Balcão', canal: 2, relogio_s: 420, no_maximo: '2027-10-08' });
      // No banco, a imagem está cifrada: nem o começo dela aparece.
      const desenho = oBalcaoDesenhado();
      expect(g.conteudo.includes(desenho.subarray(0, 8))).toBe(false);
      expect(g.conteudo.subarray(0, 3).toString()).toBe('v1:');
      expect(await tela.imagem(p(), c.id, daLinha(c))).toEqual({ bytes: desenho, tipo: 'image/png' });

      const depois = await tela.caso(p(), c.id);
      expect(depois.imagens).toMatchObject({ prontos: 1, apaga: { em: '08/10', aberto: true }, abriu: { voce: true, nome: 'Paula Presidente', em: '12/07', hora: '10:00' } });
      expect(depois.faltam.map((l: any) => l.recorte.situacao)).toEqual(['nenhum', 'pronto', 'nenhum', 'nenhum']);
      expect((await banco.trilha('caixa_')).map((t) => [t.acao, t.detalhe, t.de, t.loja])).toEqual([
        ['so_presidente_caixa_conferido_recorte_pediu', { deNovo: false }, c.id, banco.centro.id], ['so_presidente_caixa_conferido_recorte_abriu', {}, c.id, banco.centro.id],
      ]);
    });

    it('dois toques são um recorte só: uma linha, uma chave e uma cópia lá', async () => {
      const c = await tudoPronto();
      const feitos = await Promise.all([1, 2, 3].map(() => tela.pedir(p(), c.id, daLinha(c))));
      expect(feitos.every((f) => ['pedido', 'pronto'].includes(f.situacao))).toBe(true);
      expect(new Set(tela.farol.pedidos().map((x) => x.chave)).size).toBe(1);
      expect(await tela.osRecortes()).toHaveLength(1);
      await tela.recorte(p(), c.id, daLinha(c));
      // Já pronto, o terceiro toque nem chega ao Farol.
      const n = tela.farol.chamadas.length;
      expect(await tela.pedir(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'pronto' });
      expect(tela.farol.chamadas).toHaveLength(n);
      expect(await banco.trilha('recorte_pediu')).toHaveLength(1);
      // A outra linha é outro recorte.
      await tela.pedir(p(), c.id, daLinha(c, '23:19'));
      expect(new Set(tela.farol.pedidos().map((x) => x.chave)).size).toBe(2);
    });

    it('duas telas esperando o mesmo recorte: as duas veem, e ele é guardado uma vez', async () => {
      const c = await tudoPronto();
      await tela.pedir(p(), c.id, daLinha(c));
      const vistos = await Promise.all([1, 2, 3].map(() => tela.recorte(p(), c.id, daLinha(c))));
      expect(vistos.map((v) => v.situacao)).toEqual(['pronto', 'pronto', 'pronto']);
      expect(await tela.osRecortes()).toHaveLength(1);
      expect(tela.farol.guardados()).toBe(0);
    });

    it('o que já está explicado não tem o que conferir na imagem', async () => {
      const c = await tudoPronto();
      const linha = daLinha(c);
      await tela.explicar(p(), c, [linha]);
      await recusaDe(tela.pedir(p(), c.id, linha), 'LINHA_JA_EXPLICADA');
      await recusaDe(tela.pedir(p(), c.id, randomUUID()), 'LINHA_NAO_ENCONTRADA');
      await recusaDe(tela.pedir(p(), randomUUID(), linha), 'CASO_NAO_ENCONTRADO');
      expect(tela.farol.chamadas).toEqual([]);
    });

    it('o que já veio continua aberto depois de a linha ser explicada', async () => {
      const c = await tudoPronto();
      await chegou(c);
      await tela.explicar(p(), await tela.caso(p(), c.id), [daLinha(c)]);
      expect((await tela.caso(p(), c.id)).imagens.prontos).toBe(1);
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'pronto' });
    });

    it('as portas não aceitam nada além do que está no endereço', async () => {
      const c = await tudoPronto();
      const [linha, u] = [daLinha(c), p()];
      for (const abrir of [
        async () => tela.porta.pedirRecorte(u, null, c.id, linha, { caixa: 'Caixa 1' }), async () => tela.porta.verRecorte(u, null, c.id, linha, { loja: 'x' }),
        async () => tela.porta.imagemDoRecorte(u, null, c.id, linha, { tamanho: 'grande' }), async () => tela.porta.pedirRecorte(u, null, c.id, 'não é um id', {}),
      ]) expect((await abrir().then(() => null, (e) => e))?.getStatus?.()).toBe(400);
      expect(tela.farol.chamadas).toEqual([]);
    });
  });

  describe('antes de pedir, a casa em ordem (OL-8)', () => {
    it.each(TUDO)('%s: recusa com o motivo, e nada sai daqui', async (_, tirar, falta) => {
      const c = await tudoPronto();
      await tirar();
      const recusa = await recusaDe(tela.pedir(p(), c.id, daLinha(c)), 'FALTA_PARA_O_RECORTE');
      expect(recusa.details.falta.map((f: any) => f.o)).toContain(falta);
      expect(recusa.message).toContain(recusa.details.falta[0].diz);
      // Nenhum pedido ao Farol, nenhuma linha, nada na trilha.
      expect(tela.farol.chamadas).toEqual([]);
      expect(await tela.osRecortes()).toEqual([]);
      expect(await banco.trilha('recorte_')).toEqual([]);
      // O caso abre do mesmo jeito, com a hora, e diz o que falta.
      const aberto = await tela.caso(p(), c.id);
      expect(aberto.faltam.map((l: any) => l.hora)).toEqual(['23:04', '23:11', '23:19', '23:46']);
      expect(aberto.imagens.falta).toEqual(recusa.details.falta);
    });

    it('com a casa fora de ordem, a tela não fala do Farol: uma coisa de cada vez', async () => {
      await tela.ligada();
      const c = await umCaso();
      expect(c.imagens.falta.map((f: any) => f.o)).toEqual(['ciencia', 'placa']);
    });

    it('a ligação de outra loja não serve; a da empresa inteira serve', async () => {
      const c = await tudoPronto();
      await banco.q('update integracao_token_loja set unidade_id = $2 where tenant_id = $1', [T, banco.norte.id]);
      expect((await tela.caso(p(), c.id)).imagens.falta.map((f: any) => f.o)).toEqual(['farol']);
      await banco.q('update integracao_token_loja set unidade_id = null where tenant_id = $1', [T]);
      expect((await tela.caso(p(), c.id)).imagens.falta).toEqual([]);
    });
  });

  describe('quem vê', () => {
    const portas = (u: AuthUser, caso: string, linha: string, loja = onde(u)): [string, () => Promise<unknown>][] => [
      ['pedir', async () => tela.pedir(u, caso, linha, loja)], ['ver', async () => tela.recorte(u, caso, linha, loja)], ['a imagem', async () => tela.imagem(u, caso, linha, loja)],
    ];
    it('o gerente, a supervisão e a execução não passam por nenhuma porta, e a auditoria deles não sabe que o recorte existe', async () => {
      const c = await tudoPronto();
      await chegou(c);
      await tela.imagem(p(), c.id, daLinha(c));
      const n = tela.farol.chamadas.length;
      for (const u of [quem.gerente, quem.gerenteDoNorte, quem.supervisora, quem.cozinheira])
        for (const [nome, abrir] of portas(u, c.id, daLinha(c))) expect([nome, u.categoria, (await abrir().then(() => null, (e) => e))?.getStatus?.()]).toEqual([nome, u.categoria, 403]);
      expect(tela.farol.chamadas).toHaveLength(n);
      const [delas, dele] = [await banco.auditoria.listar(T, { ehPresidente: false }), await banco.auditoria.listar(T, { ehPresidente: true })];
      expect(JSON.stringify(delas)).not.toMatch(/recorte|caixa_conferido/);
      expect(JSON.stringify(dele)).toMatch(/recorte_abriu/);
      // A trilha não guarda a hora, o caixa, a câmera nem o pedido.
      expect(JSON.stringify((await banco.trilha('recorte_')).map((t) => t.detalhe))).toBe('[{"deNovo":false},{}]');
    });

    it('o presidente de outra empresa não acha o caso, e o desta, com outra loja escolhida, também não', async () => {
      const c = await tudoPronto();
      await chegou(c);
      await banco.loja(T2, 'Loja Sul');
      const alheia = await banco.usuario(T2, 'Outra Presidente', 'presidente', null);
      for (const [, abrir] of [...portas(alheia, c.id, daLinha(c)), ...portas(p(), c.id, daLinha(c), banco.norte.id)]) await recusaDe(abrir(), 'CASO_NAO_ENCONTRADO');
      expect(await tela.osRecortes(T2)).toEqual([]);
    });

    it('com a conferência desligada na distribuição, nenhuma porta existe', async () => {
      const c = await tudoPronto();
      await chegou(c);
      delete process.env.CAIXA_CONFERIDO;
      for (const [nome, abrir] of portas(p(), c.id, daLinha(c))) expect([nome, (await abrir().then(() => null, (e) => e))?.getStatus?.()]).toEqual([nome, 404]);
      await expect(tela.asCameras(p())).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('quando não vem', () => {
    const depoisDe = async (c: any): Promise<any> => {
      const r = await tela.pedir(p(), c.id, daLinha(c));
      // O caso abre igual, com a hora de cada um.
      expect((await tela.caso(p(), c.id)).faltam.map((l: any) => l.hora)).toEqual(['23:04', '23:11', '23:19', '23:46']);
      return r;
    };
    it.each([
      ['o Farol fora do ar', () => void (tela.farol.fora = true), 'farol_fora', 'O Farol não respondeu agora.'],
      ['o Farol sem esta rota', () => void (tela.farol.velho = true), 'farol_velho', 'O Farol desta loja ainda não manda o recorte.'],
      ['a loja que não está lá', () => void (tela.farol.desvio = () => problema(404, 'loja_nao_ligada')), 'loja_fora_do_farol', 'Esta loja não está ligada no Farol.'],
      ['a credencial recusada', () => void (tela.farol.desvio = () => problema(403, 'credencial_sem_recorte')), 'farol_recusou', 'O Farol não aceitou o pedido. Quem resolve é a DMS.'],
      ['muitos pedidos', () => void (tela.farol.desvio = () => problema(429, 'limite')), 'limite', 'Foram muitos pedidos em pouco tempo. Peça de novo em alguns minutos.'],
      ['uma resposta gigante', () => void (tela.farol.desvio = () => grandeDemais()), 'resposta_torta', 'O Farol respondeu de um jeito que não entendi. Não guardei nada.'],
      ['uma página no lugar', () => void (tela.farol.desvio = () => new Response('<html>')), 'resposta_torta', 'O Farol respondeu de um jeito que não entendi. Não guardei nada.'],
      ['o recorte de outro caixa', () => void (tela.farol.desvio = () => Response.json(CONTRATO.porta.respostas.pronto)), 'resposta_torta', 'O Farol respondeu de um jeito que não entendi. Não guardei nada.'],
      ['sem a área marcada', () => void (tela.farol.semRecorte = 'falta_a_area'), 'falta_a_area', 'Falta marcar a área deste caixa numa câmera, no Farol.'],
      ['o programa da loja antigo', () => void (tela.farol.semRecorte = 'programa_antigo'), 'programa_antigo', 'O programa do Farol na loja precisa ser atualizado para mandar o recorte.'],
    ])('%s: o caso abre com o motivo, e nada fica guardado', async (_, acontece, motivo, frase) => {
      const c = await tudoPronto();
      acontece();
      expect(await depoisDe(c)).toMatchObject({ situacao: 'sem_recorte', motivo, frase, deNovo: true, imagem: null });
      expect(await tela.osRecortes()).toEqual([expect.objectContaining({ situacao: 'sem_recorte', motivo, conteudo: null, bytes: null })]);
      await recusaDe(tela.imagem(p(), c.id, daLinha(c)), 'RECORTE_NAO_ENCONTRADO');
      expect((await tela.caso(p(), c.id)).imagens.prontos).toBe(0);
    });

    it.each([
      ['a imagem com outra marca', () => naResposta(oBalcaoDesenhado(), { marca: 'a'.repeat(64) })], ['o que não é imagem', () => naResposta(Buffer.from('<svg onload=alert(1)>'), { tipo: 'image/svg+xml' })],
      ['um PDF com nome de imagem', () => naResposta(Buffer.from('%PDF-1.7 oi'), { tipo: 'image/jpeg' })], ['maior do que o combinado', () => naResposta(oBalcaoDesenhado(1920, 1080), { largura: 1920, altura: 1080 })],
    ])('%s: não fica guardada, e a cópia de lá é apagada', async (_, imagem) => {
      const c = await tudoPronto();
      tela.farol.imagem = imagem();
      expect(await chegou(c)).toMatchObject({ situacao: 'sem_recorte', motivo: 'imagem_recusada', frase: 'A imagem chegou com defeito, e não guardei.' });
      expect((await tela.osRecortes())[0]).toMatchObject({ conteudo: null, no_farol: false });
      expect(tela.farol.guardados()).toBe(0);
    });

    it('a câmera de um lugar íntimo: o Regem recusa mesmo que o Farol mande', async () => {
      const c = await tudoPronto();
      tela.farol.camera = { nome: 'Vestiário', canal: 9 };
      tela.farol.demora = 0;
      expect(await tela.pedir(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'sem_recorte', motivo: 'camera_nao_pode' });
      expect((await tela.osRecortes())[0].conteudo).toBeNull();
    });

    it('"Pedir de novo": a mesma chave quando talvez não tenha chegado, outra quando o Farol já tinha respondido', async () => {
      const c = await tudoPronto();
      tela.farol.fora = true;
      await tela.pedir(p(), c.id, daLinha(c));
      tela.farol.fora = false;
      tela.farol.falhaDepois = 'gravador_fora';
      await tela.pedir(p(), c.id, daLinha(c));
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'sem_recorte', motivo: 'gravador_fora', frase: 'O gravador da loja não respondeu.' });
      tela.farol.falhaDepois = null;
      expect(await chegou(c)).toMatchObject({ situacao: 'pronto' });
      const chaves = tela.farol.pedidos().map((x) => x.chave);
      expect(chaves).toHaveLength(3);
      expect([chaves[0] === chaves[1], chaves[1] === chaves[2]]).toEqual([true, false]);
      expect(await tela.osRecortes()).toHaveLength(1);
      expect((await banco.trilha('recorte_pediu')).map((t) => t.detalhe)).toEqual([{ deNovo: false }, { deNovo: true }, { deNovo: true }]);
    });

    it('a hora que o gravador já apagou não se pede de novo: o toque não chega ao Farol', async () => {
      const c = await tudoPronto();
      tela.farol.falhaDepois = 'hora_apagada';
      expect(await chegou(c)).toMatchObject({ motivo: 'hora_apagada', deNovo: false, frase: 'O gravador da loja já apagou essa hora.' });
      const n = tela.farol.chamadas.length;
      expect(await tela.pedir(p(), c.id, daLinha(c))).toMatchObject({ motivo: 'hora_apagada' });
      expect(tela.farol.chamadas).toHaveLength(n);
    });

    it('o Farol aceitou e sumiu: a tela espera a próxima pergunta, e desiste quando passa do tempo', async () => {
      const c = await tudoPronto();
      await tela.pedir(p(), c.id, daLinha(c));
      tela.farol.fora = true;
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'pedido' });
      tela.passam(DESISTE_DEPOIS / MINUTO + 1);
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'sem_recorte', motivo: 'farol_fora', deNovo: true });
      // A cópia que talvez exista lá continua marcada, e a rotina cuida dela.
      expect((await tela.osRecortes())[0]).toMatchObject({ no_farol: true });
      tela.farol.fora = false;
      await tela.doRecorte.umaBusca(T);
      expect((await tela.osRecortes())[0]).toMatchObject({ no_farol: false });
      expect(tela.farol.guardados()).toBe(0);
    });
  });

  describe('o relógio do gravador', () => {
    it('7 minutos adiantado: o pedido leva a hora certa do caixa, e a tela diz a hora que aparece no gravador', async () => {
      const c = await tudoPronto();
      const veio = await chegou(c);
      expect(tela.farol.pedidos()[0].corpo.hora).toBe('2027-07-11T02:11:00.000Z');
      expect([veio.gravador.das, veio.gravador.ate, veio.relogio.diz]).toEqual(['23:17', '23:19', '7 minutos adiantado']);
    });
    it('sem ninguém ter medido: "não sei", e nenhum zero inventado no banco', async () => {
      const c = await tudoPronto();
      tela.farol.relogioS = null;
      const veio = await chegou(c);
      expect(veio.relogio).toEqual({ situacao: 'nao_sei', minutos: 0, adiantado: false, diz: 'Ninguém mediu ainda' });
      expect([veio.gravador.das, veio.gravador.ate]).toEqual(['23:10', '23:12']);
      expect((await tela.osRecortes())[0].relogio_s).toBeNull();
    });
    it('"Fica lá até" só quando a loja contou por quantos dias o gravador guarda; passado, diz que já saiu', async () => {
      const c = await tudoPronto();
      expect((await chegou(c)).gravador).toMatchObject({ ficaAte: null, jaSaiu: false });
      await tela.respondeu(banco.centro, 1);
      expect((await tela.recorte(p(), c.id, daLinha(c))).gravador).toMatchObject({ ficaAte: '11/07', jaSaiu: true });
      expect((await tela.caso(p(), c.id)).imagens.noGravador).toEqual({ ficaAte: '11/07', jaSaiu: true, semGravacao: false });
    });
    it('o que o Farol mediu no gravador vale quando acaba antes do que a loja contou; a medida velha, e o Farol que não manda o campo, deixam como estava', async () => {
      await tela.respondeu(banco.centro, 30);
      const c = await tudoPronto();
      const [HORA, hoje] = [3_600_000, naLoja('2027-07-12', '06:12')];
      const medida = (horas: number | null, em = Date.parse(hoje)) => ({ mais_antiga: horas === null ? null : new Date(em - horas * HORA).toISOString(), medida_em: new Date(em).toISOString() });
      const com = async (gravacao: unknown, canal = 2): Promise<any> => {
        tela.farol.cameras = [umaCamera({ canal, gravacao })];
        tela.passam(2);
        await tela.asCameras(p(), banco.centro.id);
        return (await tela.caso(p(), c.id)).imagens.noGravador;
      };
      const DA_LOJA = { ficaAte: '09/08', jaSaiu: false, semGravacao: false };
      // A primeira que falta olhar é das 23:04 de sábado.
      expect(await com(medida(15))).toEqual({ ficaAte: '11/07, às 14:04', jaSaiu: true, semGravacao: false });
      expect(await com(medida(50))).toEqual({ ficaAte: '13/07, às 01:04', jaSaiu: false, semGravacao: false });
      expect(await com(medida(5 * 24))).toEqual({ ficaAte: '15/07', jaSaiu: false, semGravacao: false });
      expect(await com(medida(40 * 24))).toEqual(DA_LOJA);
      expect(await com(medida(null))).toEqual({ ficaAte: null, jaSaiu: false, semGravacao: true });
      expect(await com(medida(15, Date.parse(hoje) - 72 * HORA))).toEqual(DA_LOJA);
      for (const semMedida of [undefined, null, 'quinze horas', { mais_antiga: 'ontem', medida_em: 'hoje' }]) expect(await com(semMedida)).toEqual(DA_LOJA);
      // O recorte que veio de outra câmera não usa a medida desta.
      await com(medida(15), 9);
      await chegou(c);
      expect((await tela.recorte(p(), c.id, daLinha(c))).gravador).toMatchObject({ camera: expect.stringMatching(/^câmera 2/), ...DA_LOJA });
    });
    it('a câmera que já estava parada naquela hora: a linha diz, antes de alguém pedir', async () => {
      const c = await tudoPronto();
      tela.farol.cameras = [umaCamera({ imagem: 'sem', sem_imagem_desde: new Date(naLoja(SABADO, '23:15')).toISOString() })];
      await tela.asCameras(p(), banco.centro.id);
      expect((await tela.caso(p(), c.id)).faltam.map((l: any) => [l.hora, l.recorte.semImagem])).toEqual([['23:04', false], ['23:11', false], ['23:19', true], ['23:46', true]]);
    });
  });

  describe('o prazo (OL-7)', () => {
    /** Um caso inteiro explicado, com um recorte guardado. */
    const fechado = async (): Promise<any> => {
      const c = await tudoPronto();
      await chegou(c);
      const agora = await tela.caso(p(), c.id);
      await tela.explicar(p(), agora, agora.faltam.map((l: any) => l.id));
      return c;
    };
    const limpa = () => tela.doRecorte.umaLimpeza(T);
    const aMeiaNoite = (dia: string) => tela.em(naLoja(dia, '00:01'));

    it('30 dias depois do turno, com o caso explicado: na véspera fica, no dia sai o arquivo e a linha', async () => {
      const c = await fechado();
      expect((await tela.caso(p(), c.id)).imagens).toMatchObject({ prontos: 1, apaga: { em: '09/08', aberto: false } });
      aMeiaNoite('2027-08-08');
      expect(await limpa()).toEqual({ apagados: 0, falharam: 0 });
      aMeiaNoite('2027-08-09');
      // Antes de a rotina passar, a tela já não mostra.
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'nenhum', imagem: null, apagaEm: null });
      await recusaDe(tela.imagem(p(), c.id, daLinha(c)), 'RECORTE_NAO_ENCONTRADO');
      await recusaDe(tela.pedir(p(), c.id, daLinha(c)), 'RECORTE_VENCIDO');
      expect((await tela.caso(p(), c.id)).imagens).toMatchObject({ prontos: 0, apaga: null, abriu: null });
      expect(await limpa()).toEqual({ apagados: 1, falharam: 0 });
      expect(await tela.osRecortes()).toEqual([]);
      expect(await limpa()).toEqual({ apagados: 0, falharam: 0 });
    });

    it('15 e 60, pelo ajuste; só os três valores', async () => {
      await fechado();
      const a = await tela.ajustes(p());
      expect(a.guardaRecorteDias).toBe(30);
      const b = await tela.porta.mudarAjustes(p(), { versao: a.versao, guardaRecorteDias: 15 });
      expect([b.guardaRecorteDias, b.versao]).toEqual([15, a.versao + 1]);
      await recusaDe((async () => tela.porta.mudarAjustes(p(), { versao: a.versao, guardaRecorteDias: 60 }))(), 'MUDOU');
      for (const dias of [0, 29, 90, '30', null]) expect((await (async () => tela.porta.mudarAjustes(p(), { versao: b.versao, guardaRecorteDias: dias }))().then(() => null, (e) => e))?.getStatus?.()).toBe(400);
      aMeiaNoite('2027-07-24');
      expect(await limpa()).toEqual({ apagados: 0, falharam: 0 });
      aMeiaNoite('2027-07-25');
      expect(await limpa()).toEqual({ apagados: 1, falharam: 0 });
      expect((await banco.trilha('caixa_conferido_ajustes')).map((t) => t.detalhe)).toEqual([{ ligado: true, aPartirDe: 4, guardaRecorteDias: 15, pedeSozinho: false }]);
    });

    it('o do caso aberto fica passados os 30 dias, e sai aos 90 mesmo aberto', async () => {
      const c = await tudoPronto();
      await chegou(c);
      aMeiaNoite('2027-09-20');
      expect(await limpa()).toEqual({ apagados: 0, falharam: 0 });
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'pronto', apagaEm: '08/10' });
      aMeiaNoite('2027-10-08');
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'nenhum' });
      expect(await limpa()).toEqual({ apagados: 1, falharam: 0 });
      expect(await tela.osRecortes()).toEqual([]);
    });

    it('fechar o caso velho encurta o prazo: o que já passou dos 30 dias sai na próxima volta', async () => {
      const c = await tudoPronto();
      await chegou(c);
      aMeiaNoite('2027-08-20');
      const agora = await tela.caso(p(), c.id);
      await tela.explicar(p(), agora, agora.faltam.map((l: any) => l.id));
      expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'nenhum' });
      expect(await limpa()).toEqual({ apagados: 1, falharam: 0 });
    });

    it('o apagar que falha fica para a próxima hora, e a tela continua sem mostrar', async () => {
      const c = await fechado();
      aMeiaNoite('2027-08-09');
      // O banco finge que apagou: a linha continua lá, e a conferência pega.
      await banco.q(`create or replace function nao_apaga() returns trigger language plpgsql as $$ begin return null; end $$`);
      await banco.q('create trigger nao_apaga before delete on caixa_recorte for each row execute function nao_apaga()');
      try {
        expect(await limpa()).toEqual({ apagados: 0, falharam: 1 });
        expect(await tela.osRecortes()).toHaveLength(1);
        expect(await tela.recorte(p(), c.id, daLinha(c))).toMatchObject({ situacao: 'nenhum' });
      } finally {
        await banco.q('drop trigger nao_apaga on caixa_recorte');
      }
      expect(await limpa()).toEqual({ apagados: 1, falharam: 0 });
      expect(await tela.osRecortes()).toEqual([]);
    });

    it('com a conferência desligada na distribuição, o prazo vale do mesmo jeito', async () => {
      await fechado();
      delete process.env.CAIXA_CONFERIDO;
      aMeiaNoite('2027-08-09');
      expect(await limpa()).toEqual({ apagados: 1, falharam: 0 });
    });

    it('o caso que vira só contagem leva os recortes dele', async () => {
      const c = await fechado();
      // Um recorte que a rotina do prazo não tirou, de propósito.
      tela.em(new Date(AGORA.getTime() + 91 * DIA).toISOString());
      expect(await tela.casos.virarContagem(T)).toBeGreaterThan(0);
      expect(await tela.osRecortes()).toEqual([]);
      await recusaDe(tela.caso(p(), c.id), 'CASO_NAO_ENCONTRADO');
    });
  });

  describe('o que anda sozinho', () => {
    it('quem fechou a tela enquanto esperava acha o recorte pronto depois', async () => {
      const c = await tudoPronto();
      await tela.pedir(p(), c.id, daLinha(c));
      expect(await tela.doRecorte.umaBusca(T)).toEqual({ vistos: 1, falharam: 0 });
      expect((await tela.caso(p(), c.id)).faltam.map((l: any) => l.recorte.situacao)).toEqual(['nenhum', 'pronto', 'nenhum', 'nenhum']);
      // Nada pendente: a volta seguinte não fala com o Farol.
      const n = tela.farol.chamadas.length;
      expect(await tela.doRecorte.umaBusca(T)).toEqual({ vistos: 0, falharam: 0 });
      expect(tela.farol.chamadas).toHaveLength(n);
    });

    it('a cópia que o Farol não confirmou ter apagado é pedida de novo, até ele confirmar ou ela morrer sozinha', async () => {
      const c = await tudoPronto();
      tela.farol.naoApaga = true;
      expect(await chegou(c)).toMatchObject({ situacao: 'pronto' });
      expect((await tela.osRecortes())[0].no_farol).toBe(true);
      await tela.doRecorte.umaBusca(T);
      expect(tela.farol.pedidos('DELETE')).toHaveLength(2);
      tela.passam(24 * 60 + 1);
      await tela.doRecorte.umaBusca(T);
      expect(tela.farol.pedidos('DELETE')).toHaveLength(2);
      expect((await tela.osRecortes())[0]).toMatchObject({ no_farol: false, situacao: 'pronto' });
    });

    it('com a conferência desligada na distribuição: nada novo é pedido, e a cópia de lá é apagada mesmo assim', async () => {
      const c = await tudoPronto();
      tela.farol.naoApaga = true;
      await chegou(c);
      await tela.pedir(p(), c.id, daLinha(c, '23:19'));
      tela.farol.naoApaga = false;
      delete process.env.CAIXA_CONFERIDO;
      const [gets, n] = [tela.farol.pedidos('GET').length, tela.farol.pedidos().length];
      await tela.doRecorte.umaBusca(T);
      expect([tela.farol.pedidos('GET').length, tela.farol.pedidos().length]).toEqual([gets, n]);
      expect((await tela.osRecortes()).map((r) => [r.situacao, r.no_farol])).toEqual([['pronto', false], ['pedido', true]]);
    });
  });

  describe('o recorte que nasce com o caso (OL4)', () => {
    const PRECO: Record<string, number> = { '23:04': 10, '23:11': 40, '23:19': 30, '23:46': 20 };
    /** O turno de sábado com quatro cancelamentos sem explicação, cada um de um valor. Nada pediu nada ainda. */
    const nasceu = async (): Promise<any> => {
      turno = await tela.turno(banco.centro, caixa2, SABADO);
      await tela.historia(turno, [1, 1, 1, 1]);
      for (const [i, hora] of Object.keys(PRECO).entries()) await tela.semMotivo(turno, hora, { itens: [{ nome: `Prato ${i}`, preco: PRECO[hora] }], numero: 212 + i });
      await tela.volta();
      return tela.caso(p(), (await tela.doTurno(turno)).id);
    };
    const busca = () => tela.doRecorte.umaBusca(T);
    /** As horas do caixa que foram ao Farol, uma por chave. */
    const pedidas = (): string[] => [...new Map(tela.farol.pedidos().map((x) => [x.chave, x.corpo.hora])).values()].map((h) => new Date(Date.parse(h) - 3 * 60 * MINUTO).toISOString().slice(11, 16)).sort();
    const situacoes = async (c: any) => (await tela.caso(p(), c.id)).faltam.map((l: any) => [l.hora, l.recorte.situacao]);

    it('desligado, como vem de fábrica: o caso nasce, e nada é pedido', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      await banco.q('delete from caixa_recorte_ajuste where tenant_id = $1', [T]);
      const c = await nasceu();
      expect(await busca()).toEqual({ vistos: 0, falharam: 0 });
      expect([tela.farol.chamadas, await tela.osRecortes()]).toEqual([[], []]);
      expect(c.imagens).toMatchObject({ falta: [], sozinhos: 0 });
      expect((await tela.ajustes(p())).sozinho).toEqual({ ligado: false, falta: [], fora: ['Loja Norte'], porTurno: 3, porDia: 10 });
    });

    it('ligado: as três de maior valor vêm sozinhas, uma vez só, e a quarta o presidente ainda pode pedir', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      const c = await nasceu();
      expect(await busca()).toEqual({ vistos: 3, falharam: 0 });
      expect(await situacoes(c)).toEqual([['23:04', 'nenhum'], ['23:11', 'pedido'], ['23:19', 'pedido'], ['23:46', 'pedido']]);
      expect(await busca()).toEqual({ vistos: 3, falharam: 0 });
      expect(await situacoes(c)).toEqual([['23:04', 'nenhum'], ['23:11', 'pronto'], ['23:19', 'pronto'], ['23:46', 'pronto']]);
      expect((await tela.caso(p(), c.id)).imagens).toMatchObject({ prontos: 3, sozinhos: 3, abriu: null });
      expect(pedidas()).toEqual(['23:11', '23:19', '23:46']);
      expect(tela.farol.guardados()).toBe(0);
      // As voltas seguintes não pedem mais nada: nem as mesmas, nem a quarta.
      const n = tela.farol.chamadas.length;
      for (let i = 0; i < 2; i++) expect(await busca()).toEqual({ vistos: 0, falharam: 0 });
      expect(tela.farol.chamadas).toHaveLength(n);
      // A trilha diz que foi o Regem, e quantos. Nunca a hora, o caixa nem uma pessoa.
      expect((await banco.trilha('recorte_')).map((t) => [t.acao, t.detalhe, t.de, t.ator, t.perfil])).toEqual([['so_presidente_caixa_conferido_recorte_pediu_sozinho', { quantos: 3 }, c.id, null, null]]);
      expect(await chegou(c, '23:04')).toMatchObject({ situacao: 'pronto' });
      expect((await tela.osRecortes()).map((r) => r.sozinho)).toEqual([false, true, true, true]);
      expect((await tela.caso(p(), c.id)).imagens).toMatchObject({ prontos: 4, sozinhos: 3 });
    });

    it('duas voltas e o toque do presidente ao mesmo tempo: um pedido por linha', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      const c = await nasceu();
      await Promise.all([busca(), busca(), tela.pedir(p(), c.id, daLinha(c)), busca()]);
      await busca();
      expect(await tela.osRecortes()).toHaveLength(new Set(tela.farol.pedidos().map((x) => x.chave)).size);
      expect(new Set(tela.farol.pedidos().map((x) => x.corpo.hora)).size).toBe(new Set(tela.farol.pedidos().map((x) => x.chave)).size);
      expect((await tela.osRecortes()).filter((r) => r.sozinho).length).toBeLessThanOrEqual(3);
      expect((await tela.osRecortes()).every((r) => r.tentativa === 1)).toBe(true);
    });

    it.each([
      ...TUDO,
      ['o aviso que só fala em pedir', () => banco.q(`update documento_controlado set conteudo = jsonb_build_object('texto', 'O presidente pode pedir a imagem da câmera do caixa, com o rosto apagado.') where tenant_id = $1`, [T]), 'aviso_sozinha'],
      ['o aviso que não dá para ler daqui', () => banco.q(`update documento_controlado set conteudo = '{}' where tenant_id = $1`, [T]), 'aviso_sozinha'],
      ['o texto que mudou depois de a equipe ler', () => banco.q(`update ciencia set data = (select d.updated_at - interval '1 minute' from documento_controlado d where d.id = documento_id) where tenant_id = $1`, [T]), 'aviso_sozinha'],
    ] as typeof TUDO)('%s: nada é pedido, e o ajuste diz o que falta', async (_, tirar, falta) => {
      await tela.nasceComOCaso(quem, banco.centro);
      await nasceu();
      await tirar();
      expect(await busca()).toEqual({ vistos: 0, falharam: 0 });
      expect([tela.farol.chamadas, await tela.osRecortes(), await banco.trilha('recorte_')]).toEqual([[], [], []]);
      const { sozinho } = await tela.ajustes(p());
      expect(sozinho.ligado).toBe(true);
      expect(sozinho.falta.map((f: any) => f.o)).toContain(falta);
    });

    it('confere de novo a cada volta: a placa que faltava foi posta, e aí ele pede', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      await banco.q('delete from dados_camera_placa where tenant_id = $1', [T]);
      await nasceu();
      expect(await busca()).toEqual({ vistos: 0, falharam: 0 });
      await tela.placa(banco.centro);
      expect(await busca()).toEqual({ vistos: 3, falharam: 0 });
    });

    it('o que aconteceu antes de o presidente ligar não é pedido, nem quando o caso nasce depois', async () => {
      await tela.nasceComOCaso(quem, banco.centro, { desde: naLoja(SABADO, '23:15') });
      await nasceu();
      await busca();
      expect(pedidas()).toEqual(['23:19', '23:46']);
    });

    it('só o que ninguém explicou: a linha dita, a câmera que já estava parada e o caso de que o presidente já cuidou ficam de fora', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      const c = await nasceu();
      await tela.explicar(p(), c, [daLinha(c, '23:11')]);
      tela.farol.cameras = [umaCamera({ imagem: 'sem', sem_imagem_desde: new Date(naLoja(SABADO, '23:30')).toISOString() })];
      await tela.asCameras(p(), banco.centro.id);
      await busca();
      expect(pedidas()).toEqual(['23:04', '23:19']);

      await banco.q('delete from caixa_recorte where tenant_id = $1', [T]);
      await tela.conversa(p(), await tela.caso(p(), c.id), 'acompanha');
      await busca();
      expect(await tela.osRecortes()).toEqual([]);
    });

    it('o teto: três por turno e dez por dia em cada loja; no dia seguinte segue, ainda com três por turno', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      await tela.tipoDeSangria();
      // A sangria sem o tipo dito é caso sozinha: quatro caixas do centro, com quatro em cada um, e um do norte, que não tem a placa.
      for (let i = 0; i < 4; i++) {
        const t = await tela.turno(banco.centro, await tela.terminal(banco.centro, `Caixa ${5 + i}`), SABADO);
        for (let j = 0; j < 4; j++) await tela.sangria(t, `2${j}:0${i}`, 100 - i * 10 - j);
      }
      const doNorte = await tela.turno(banco.norte, await tela.terminal(banco.norte, 'Caixa 1'), SABADO);
      await tela.sangria(doNorte, '20:30', 500);
      await tela.volta();
      const porTurno = async () => (await banco.q(`select k.caixa, count(*)::int as n from caixa_recorte r join caixa_caso k on k.id = r.caso_id where r.tenant_id = $1 group by 1 order by 1`, [T])).map((l) => [l.caixa, l.n]);
      expect(await busca()).toEqual({ vistos: 10, falharam: 0 });
      expect(await porTurno()).toEqual([['Caixa 5', 3], ['Caixa 6', 3], ['Caixa 7', 3], ['Caixa 8', 1]]);
      await busca();
      expect(await tela.osRecortes()).toHaveLength(10);
      tela.passam(24 * 60);
      await busca();
      expect(await porTurno()).toEqual([['Caixa 5', 3], ['Caixa 6', 3], ['Caixa 7', 3], ['Caixa 8', 3]]);
    });

    it('o computador da loja desligado depois do turno: tenta de novo de hora em hora, no mesmo recorte, até ele voltar', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      const c = await nasceu();
      tela.farol.semRecorte = 'programa_desligado';
      await busca();
      expect((await tela.osRecortes()).map((r) => [r.situacao, r.motivo])).toEqual(Array(3).fill(['sem_recorte', 'programa_desligado']));
      const n = tela.farol.pedidos().length;
      tela.passam(59);
      await busca();
      expect(tela.farol.pedidos()).toHaveLength(n);
      tela.farol.semRecorte = null;
      tela.passam(1);
      await busca();
      await busca();
      expect(await situacoes(c)).toEqual([['23:04', 'nenhum'], ['23:11', 'pronto'], ['23:19', 'pronto'], ['23:46', 'pronto']]);
      expect(await tela.osRecortes()).toHaveLength(3);
      expect(await banco.trilha('recorte_')).toHaveLength(1);
    });
    it('depois de um dia ele para de tentar; e o que espera alguém resolver não é tentado nenhuma vez', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      await nasceu();
      tela.farol.semRecorte = 'programa_desligado';
      await busca();
      tela.passam(24 * 60 + 1);
      const n = tela.farol.pedidos().length;
      await busca();
      expect(tela.farol.pedidos()).toHaveLength(n);
      await banco.q('delete from caixa_recorte where tenant_id = $1', [T]);
      tela.farol.semRecorte = 'falta_a_area';
      await busca();
      const m = tela.farol.pedidos().length;
      tela.passam(61);
      await busca();
      expect([m, tela.farol.pedidos().length]).toEqual([n + 3, n + 3]);
    });

    it('uma empresa que falha não segura a busca das outras, nem a dela', async () => {
      await tela.nasceComOCaso(quem, banco.centro);
      const c = await nasceu();
      await tela.pedir(p(), c.id, daLinha(c));
      const nascer = jest.spyOn(tela.recortes, 'pedirSozinho').mockRejectedValue(new Error('o banco caiu'));
      try {
        expect(await busca()).toEqual({ vistos: 1, falharam: 1 });
      } finally {
        nascer.mockRestore();
      }
      expect((await situacoes(c))[1]).toEqual(['23:11', 'pronto']);
    });

    describe('ligar', () => {
      const mudar = async (corpo: object, u = p()) => tela.porta.mudarAjustes(u, { versao: (await tela.ajustes(p())).versao, ...corpo });
      it('com tudo pronto em uma loja, liga, diz onde ainda não vale e fica na trilha; desligar não pede nada', async () => {
        await tela.nasceComOCaso(quem, banco.centro);
        await banco.q('delete from caixa_recorte_ajuste where tenant_id = $1', [T]);
        const a = await mudar({ pedeSozinho: true });
        expect(a.sozinho).toEqual({ ligado: true, falta: [], fora: ['Loja Norte'], porTurno: 3, porDia: 10 });
        // A mesma coisa outra vez não grava de novo.
        expect((await mudar({ pedeSozinho: true })).versao).toBe(a.versao);
        await banco.q('delete from dados_camera_placa where tenant_id = $1', [T]);
        expect((await mudar({ pedeSozinho: false })).sozinho).toMatchObject({ ligado: false });
        expect((await banco.trilha('sozinho_')).map((t) => [t.acao.replace('so_presidente_caixa_conferido_', ''), t.ator])).toEqual([['sozinho_ligou', p().colaboradorId], ['sozinho_desligou', p().colaboradorId]]);
        // Ligou agora, e não desde o dia 1º: o sábado que passou não entra.
        const [{ desde }] = await banco.q('select pede_sozinho_em as desde from caixa_recorte_ajuste where tenant_id = $1', [T]);
        expect(new Date(desde).toISOString()).toBe(AGORA.toISOString());
      });

      it.each(TUDO.filter(([, , falta]) => falta !== 'desligada'))('%s: não liga, e diz o que falta', async (_, tirar, falta) => {
        await tela.nasceComOCaso(quem, banco.centro);
        await banco.q('delete from caixa_recorte_ajuste where tenant_id = $1', [T]);
        await tirar();
        const r = await recusaDe(mudar({ pedeSozinho: true }), 'FALTA_PARA_O_SOZINHO');
        expect(r.details.falta.map((f: any) => f.o)).toContain(falta);
        expect(r.message).toContain(r.details.falta[0].diz);
        expect((await tela.ajustes(p())).sozinho.ligado).toBe(false);
        expect(await banco.trilha('sozinho_')).toEqual([]);
      });

      it('a equipe que só leu o aviso de antes não basta: publicado o novo, falta cada um ler', async () => {
        await tela.prontoParaORecorte(quem, banco.centro);
        expect((await recusaDe(mudar({ pedeSozinho: true }), 'FALTA_PARA_O_SOZINHO')).details.falta).toEqual([{ o: 'aviso_sozinha', diz: 'O aviso que a equipe confirmou não diz que a imagem pode ser guardada sozinha. Publique o aviso novo.' }]);
        // À mão, o recorte continua valendo com o aviso de antes.
        expect((await umCaso()).imagens.falta).toEqual([]);
        const { versao } = await tela.ajustes(p());
        const novo = await tela.porta.ciencia(p(), { versao, id: randomUUID(), texto: AVISO_A_EQUIPE.texto });
        expect((await recusaDe(mudar({ pedeSozinho: true }), 'FALTA_PARA_O_SOZINHO')).details.falta.map((f: any) => f.o)).toEqual(['ciencia']);
        for (const u of tela.aEquipe(quem)) await tela.leu(u, novo.documentoId as string);
        expect((await mudar({ pedeSozinho: true })).sozinho.ligado).toBe(true);
      });

      it('desligar a conferência desliga junto, e ligá-la de novo não o traz de volta; com ela desligada, ele não liga', async () => {
        await tela.nasceComOCaso(quem, banco.centro);
        expect((await mudar({ ligado: false })).sozinho.ligado).toBe(false);
        expect((await recusaDe(mudar({ pedeSozinho: true }), 'FALTA_PARA_O_SOZINHO')).details.falta[0].o).toBe('desligada');
        expect((await mudar({ ligado: true })).sozinho.ligado).toBe(false);
        expect((await mudar({ ligado: true, pedeSozinho: true })).sozinho.ligado).toBe(true);
      });

      it('só o presidente, e só sim ou não', async () => {
        await tela.nasceComOCaso(quem, banco.centro);
        for (const u of [quem.gerente, quem.supervisora, quem.cozinheira]) expect((await mudar({ pedeSozinho: true }, u).then(() => null, (e) => e))?.getStatus?.()).toBe(403);
        for (const v of ['true', 1, null, 'sim']) expect((await mudar({ pedeSozinho: v }).then(() => null, (e) => e))?.getStatus?.()).toBe(400);
      });
    });
  });

  describe('as câmeras, em Dados e câmeras', () => {
    const PARADA = { nome: 'Estoque', canal: 6, caixas: [], confere: [], imagem: 'sem', sem_imagem_desde: new Date(naLoja(SABADO, '01:00')).toISOString(), vista_em: new Date(naLoja(SABADO, '00:59')).toISOString(), relogio: null };
    beforeEach(async () => {
      await tela.ligadaAoFarol(banco.centro);
      tela.farol.cameras = [
        umaCamera({ nome: 'Salão', canal: 1, caixas: [], relogio: { adiantado_s: 10, medido_em: AGORA.toISOString() } }), umaCamera(),
        umaCamera({ ...PARADA, quedas: ['2027-07-10', '2027-07-08', '2027-07-07'].map((d) => new Date(naLoja(d, '01:00')).toISOString()) }),
      ];
    });

    it('a ordem do que se perde, as frases e o pedido de manutenção, sem endereço nem senha de nada', async () => {
      const r = await tela.asCameras(p(), banco.centro.id);
      expect(r).toMatchObject({ loja: { nome: 'Loja Centro' }, farol: 'pronto', lidoEm: 'hoje, às 10:00', deAntes: false, programa: { ligado: true }, guardaDias: null });
      expect(r.cameras.map((c: any) => [c.nome, c.situacao, c.relogio.diz, c.placa])).toEqual([['Estoque', 'parada', 'Ninguém mediu ainda', 'nao_pede'], ['Balcão', 'relogio', '7 minutos adiantado', 'falta'], ['Salão', 'ok', 'Certo', 'nao_pede']]);
      expect(r.cameras[0]).toMatchObject({ parada: { desde: 'sábado, 10/07, por volta das 01:00', vezes: 3 }, mesmaHora: true, manutencao: { titulo: 'Câmera sem imagem: Estoque', equipamentoRef: 'Câmera 6 (Estoque)', pedida: false } });
      expect(r.cameras[1].caixas).toEqual(['Caixa 2']);
      expect(r.cameras[1].manutencao).toBeNull();
      expect(JSON.stringify(r)).not.toMatch(/rtsp|http|senha|\d+\.\d+\.\d+\.\d+/);
      // O pedido de manutenção feito, ela diz que já foi pedida; o id é o da parada, e dois toques são um pedido.
      const { id, ...corpo } = r.cameras[0].manutencao;
      await banco.novo('pedido_manutencao', { id, tenant_id: T, unidade_id: banco.centro.id, titulo: corpo.titulo });
      expect((await tela.asCameras(p(), banco.centro.id)).cameras[0].manutencao).toMatchObject({ id, pedida: true });
    });

    it('o gerente vê as da loja dele, sem nada do que é do caixa; a supervisão não vê; o de outra loja também não', async () => {
      const r = await tela.asCameras(quem.gerente);
      expect(r.loja.nome).toBe('Loja Centro');
      expect(r.cameras).toHaveLength(3);
      expect(JSON.stringify(r)).not.toMatch(/caixa/i);
      await recusaDe(tela.asCameras(quem.gerente, banco.norte.id), 'LOJA_NAO_ENCONTRADA');
      await recusaDe(tela.asCameras(quem.gerenteDoNorte, banco.centro.id), 'LOJA_NAO_ENCONTRADA');
      for (const u of [quem.supervisora, quem.cozinheira]) expect((await tela.asCameras(u).then(() => null, (e) => e))?.getStatus?.()).toBe(403);
      // O ajuste de Dados e câmeras que tira o gerente de lá tira daqui também.
      await banco.q('insert into dados_ajuste (tenant_id, gerente_cameras) values ($1, false)', [T]);
      await recusaDe(tela.asCameras(quem.gerente), 'CAMERAS_DO_PRESIDENTE');
      expect((await tela.asCameras(p(), banco.centro.id)).cameras).toHaveLength(3);
      expect(await banco.trilha()).toEqual([]);
    });

    it('a loja sem o Farol, o Farol de antes e o que não respondeu: cada um com a sua frase, e a leitura de antes continua', async () => {
      const ver = () => tela.asCameras(p(), banco.centro.id);
      expect(await tela.asCameras(p(), banco.norte.id)).toMatchObject({ farol: 'sem_ligacao', cameras: [], programa: null, lidoEm: null });
      expect(tela.farol.chamadas).toEqual([]);
      tela.farol.velho = true;
      expect(await ver()).toMatchObject({ farol: 'velho', cameras: [], deAntes: false, lidoEm: null });
      tela.farol.velho = false;
      tela.passam(2);
      expect((await ver()).cameras).toHaveLength(3);
      tela.farol.fora = true;
      tela.passam(2);
      expect(await ver()).toMatchObject({ farol: 'fora', deAntes: true, lidoEm: 'hoje, às 10:02', cameras: [{ nome: 'Estoque' }, { nome: 'Balcão' }, { nome: 'Salão' }] });
      tela.farol.fora = false;
      tela.farol.desvio = () => Response.json({ cameras: 'nenhuma' });
      tela.passam(2);
      expect(await ver()).toMatchObject({ farol: 'fora', deAntes: true });
    });

    it('duas telas abertas perguntam ao Farol no máximo uma vez por minuto', async () => {
      for (let i = 0; i < 3; i++) await tela.asCameras(p(), banco.centro.id);
      expect(tela.farol.chamadas).toHaveLength(1);
      tela.passam(1);
      await tela.asCameras(quem.gerente);
      expect(tela.farol.chamadas).toHaveLength(2);
    });

    it('a câmera de um lugar íntimo não aparece na lista', async () => {
      tela.farol.cameras.push(umaCamera({ nome: 'Banheiro do salão', canal: 8 }));
      expect((await tela.asCameras(p(), banco.centro.id)).cameras.map((c: any) => c.nome)).not.toContain('Banheiro do salão');
      expect(JSON.stringify(await banco.q('select cameras from camera_leitura'))).not.toContain('Banheiro');
    });
  });

  it('a migration aplicada de novo não muda nada, e a conferência vem inteira', async () => {
    const c = await tudoPronto();
    await chegou(c);
    const feito = await tela.osRecortes();
    expect(await banco.deNovoADoRecorte()).toEqual([
      { objeto: 'as três tabelas', ok: true }, { objeto: 'os cinco índices', ok: true }, { objeto: 'RLS ligada nas três', ok: true }, { objeto: 'a separação por empresa nas três (quando ela existe neste banco)', ok: true },
    ]);
    // A 670 também: as colunas já existem, e nada muda.
    expect(await banco.deNovoADoRecorte(A_DO_SOZINHO)).toEqual([{ objeto: 'as três colunas', ok: true }, { objeto: 'o índice', ok: true }]);
    expect(await tela.osRecortes()).toEqual(feito);
  });
});
