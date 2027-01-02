import type { AuthUser } from '../../../auth/auth-user';
import { HOJE, type BancoDaFoto, type QuemMexe } from '../../camera-e-foto/banco-da-foto.teste-spec';
import { naLoja, type OCaixa } from '../../camera-e-foto/o-caixa.teste-spec';
import { FAROL_DO_TESTE, umaCamera } from '../../camera-e-foto/o-farol.teste-spec';
import { type Dita, titulos } from '../mister-da-saude.teste-spec';
import { AVISOS_DA_CAMERA } from './camera';
import { mexerNasChaves } from './chaves.teste-spec';
import { diz, type MisterDasPecas, propoe, semNbsp, textos, usa } from './mister-das-pecas.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CÂMERAS NO MISTER (OL4; chamada pela `camera-no-mister-pg.teste-spec.ts`, na mesma bancada). É segunda, 12/07/2027. A câmera da cozinha está sem
// imagem desde a 01:00 de sábado, pela terceira vez na semana. A do balcão é a do caixa, e o gerente não pode ficar sabendo disso por nenhum caminho.

export interface BancadaDasCameras {
  m: MisterDasPecas;
  foto: BancoDaFoto;
  caixa: OCaixa;
  quem: QuemMexe;
}
const as = (dia: string, hora: string): Date => new Date(naLoja(dia, hora));
const la = (dia: string, hora: string): string => as(dia, hora).toISOString();
const PAROU = la('2027-07-10', '01:00');
const SEM = { imagem: 'sem', sem_imagem_desde: PAROU, quedas: [PAROU, la('2027-07-08', '01:00'), la('2027-07-07', '01:00')] };
const O_QUE_E_DO_CAIXA = /caixa|cancelamento|rosto|vídeo/i;

export function provaDasCameras(bancada: () => BancadaDasCameras): void {
  describe('as câmeras, pelo que o Farol viu', () => {
    let m: MisterDasPecas;
    let foto: BancoDaFoto;
    let caixa: OCaixa;
    let quem: QuemMexe;
    let cozinha: any;
    const ambiente: Record<string, string | undefined> = {};

    beforeEach(async () => {
      ({ m, foto, caixa, quem } = bancada());
      for (const [k, v] of Object.entries(FAROL_DO_TESTE)) [ambiente[k], process.env[k]] = [process.env[k], v];
      cozinha = umaCamera({ nome: 'Cozinha', canal: 4, caixas: [], setor: null, relogio: null, vista_em: la(HOJE, '09:00'), ...SEM });
      caixa.farol.cameras = [cozinha, umaCamera({ nome: 'Balcão', canal: 2, vista_em: la(HOJE, '09:00') })];
      await caixa.ligadaAoFarol(foto.centro);
      await m.soOsAvisos(AVISOS_DA_CAMERA, ['camera_sem_imagem'], '{gerente}');
    });
    afterEach(() => {
      expect(caixa.farol.foraDoContrato).toEqual([]);
      for (const [k, v] of Object.entries(ambiente)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    });

    const linhasDe = (x: Dita): string[] => semNbsp(x.texto).split('\n').filter(Boolean);
    const pedidos = (): Promise<any[]> => foto.q(`select id::text as id, unidade_id::text as loja, titulo, descricao, equipamento_ref, prioridade, criado_por_id::text as quem from pedido_manutencao where tenant_id = $1 order by created_at, id`, [foto.T]);
    const abertos = async (): Promise<string[]> => (await m.avisos()).filter((a) => a.aberto).map((a) => a.tipo);
    const aTela = async (hora: string): Promise<any> => (caixa.em(la(HOJE, hora)), caixa.asCameras(quem.gerente));
    const pergunta = async (u: AuthUser, texto: string, mais: Record<string, unknown> = {}): Promise<Dita> => (await m.escreve(u, texto, propoe('camera_manutencao', mais), diz('Vai logo abaixo para conferir.')))[1];
    const comGerenteDeFora = (): Promise<any[]> =>
      foto.q(`insert into dados_ajuste (tenant_id, gerente_cameras) values ($1, false) on conflict (tenant_id) do update set gerente_cameras = false`, [foto.T]);

    it('o aviso vai ao gerente, com desde quando e quantas vezes, e nada do caixa; o toque abre o pedido que a tela abriria, uma vez', async () => {
      const [x, ...mais] = await m.volta(as(HOJE, '10:05'));
      expect([mais, x.para, titulos(x)]).toEqual([[], 'Gerente', ['Pedir a manutenção', 'Já vi']]);
      expect(linhasDe(x).slice(0, 2)).toEqual(['⚠️ Câmera Cozinha, Loja Centro: sem imagem.', 'Está sem imagem desde sábado, 10/07, por volta das 01:00. É a 3ª vez em 7 dias, sempre perto dessa hora.']);
      expect(x.texto).not.toMatch(O_QUE_E_DO_CAIXA);
      expect(textos(await m.toca(quem.gerente, x, 'Já vi'))).toEqual(['Certo. Ela continua em Configurações › Dados e câmeras › Câmeras até voltar.']);
      const naTela = (await aTela('10:06')).cameras.find((c: any) => c.nome === 'Cozinha').manutencao;
      expect(textos(await m.toca(quem.gerente, x, 'Pedir a manutenção'))).toEqual(['Pedindo agora…', expect.stringMatching(/Pedido aberto\. Acompanhe em Tarefas › Manutenção, em Pedidos\./)]);
      await m.toca(quem.gerente, x, 'Pedir a manutenção');
      expect(await pedidos()).toEqual([
        { id: naTela.id, loja: foto.centro.id, titulo: naTela.titulo, descricao: 'Sem imagem desde sábado, 10/07, por volta das 01:00. Parou 3 vezes em 7 dias.', equipamento_ref: 'Câmera 4 (Cozinha)', prioridade: 'alta', quem: quem.gerente.colaboradorId },
      ]);
      // Pedida, a tela sabe, e o aviso fecha calado.
      expect((await aTela('10:08')).cameras.find((c: any) => c.nome === 'Cozinha').manutencao.pedida).toBe(true);
      expect([await m.volta(as(HOJE, '10:20')), await abertos()]).toEqual([[], []]);
    });

    it('do aviso, da conversa e da tela, a mesma parada é um pedido só', async () => {
      const [x] = await m.volta(as(HOJE, '10:05'));
      const daDona = await pergunta(quem.presidente, 'pede o conserto da câmera da cozinha', { naConferencia: { qualCamera: 'câmera da cozinha' }, loja: 'Loja Centro' });
      expect(linhasDe(daDona)).toEqual([
        'Pedir a manutenção da câmera.', 'Câmera: Cozinha', 'Sem imagem desde sábado, 10/07, por volta das 01:00. Parou 3 vezes em 7 dias.', 'Prioridade: alta', 'O pedido aparece em Tarefas › Manutenção, em Pedidos', 'Peço? A pergunta vale por 1 hora.',
      ]);
      expect(await pedidos()).toEqual([]);
      await m.toca(quem.gerente, x, 'Pedir a manutenção');
      expect(textos(await m.toca(quem.presidente, daDona, 'Pedir a manutenção'))[1]).toMatch(/A manutenção desta câmera já estava pedida\. Acompanhe em Tarefas/);
      await m.escreve(quem.presidente, 'pede de novo', propoe('camera_manutencao', { naConferencia: {}, loja: 'Loja Centro' }), diz('Já foi pedida.'));
      expect(m.oQueAIaLeu().erro).toMatch(/^A manutenção já foi pedida: Cozinha\./);
      expect(await pedidos()).toHaveLength(1);
    });

    it('parada há mais de sete dias: o começo do Farol anda com o relógio, e continua sendo a mesma parada, o mesmo aviso e o mesmo pedido', async () => {
      const [x] = await m.volta(as(HOJE, '10:05'));
      await m.toca(quem.gerente, x, 'Pedir a manutenção');
      const [{ id }] = await pedidos();
      for (const [dia, hora, desde] of [['2027-07-17', '10:05', la('2027-07-10', '10:00')], ['2027-07-17', '11:05', la('2027-07-10', '11:00')], ['2027-07-18', '09:30', la('2027-07-11', '09:00')]] as const) {
        Object.assign(cozinha, { sem_imagem_desde: desde, quedas: [desde], vista_em: la(dia, '09:00') });
        expect(await m.volta(as(dia, hora))).toEqual([]);
        const na = (caixa.em(la(dia, hora)), await caixa.asCameras(quem.gerente)).cameras.find((c: any) => c.nome === 'Cozinha');
        expect([na.manutencao.id, na.manutencao.pedida, na.parada.desde]).toEqual([id, true, 'sábado, 10/07, por volta das 01:00']);
      }
      // Voltou e parou de novo: aí sim é outra.
      Object.assign(cozinha, { imagem: 'com', sem_imagem_desde: null, quedas: [], vista_em: la('2027-07-18', '12:00') });
      expect(await m.volta(as('2027-07-18', '12:30'))).toEqual([]);
      const deNovo = la('2027-07-18', '14:00');
      Object.assign(cozinha, { imagem: 'sem', sem_imagem_desde: deNovo, quedas: [deNovo], vista_em: la('2027-07-18', '15:00') });
      expect((await m.volta(as('2027-07-18', '15:10'))).map((l) => linhasDe(l)[1])).toEqual(['Está sem imagem desde domingo, 18/07, por volta das 14:00.']);
    });

    it('o Farol que não respondeu, e a câmera que ele deixou de ver, não são a câmera que voltou: o aviso fica, e nenhum novo abre', async () => {
      caixa.farol.fora = true;
      expect([await m.volta(as(HOJE, '10:05')), await abertos()]).toEqual([[], []]);
      caixa.farol.fora = false;
      const [x] = await m.volta(as(HOJE, '10:20'));
      expect(titulos(x)).toEqual(['Pedir a manutenção', 'Já vi']);
      caixa.farol.fora = true;
      expect([await m.volta(as(HOJE, '10:35')), await abertos()]).toEqual([[], ['camera_sem_imagem']]);
      caixa.farol.fora = false;
      Object.assign(cozinha, { imagem: 'nao_sei', sem_imagem_desde: null, quedas: [], vista_em: null });
      expect([await m.volta(as(HOJE, '10:50')), await abertos()]).toEqual([[], ['camera_sem_imagem']]);
      // No toque, sem ver a câmera, nada se pede, e a resposta diz por quê.
      expect(textos(await m.toca(quem.gerente, x, 'Pedir a manutenção'))[1]).toMatch(/^Não deu: agora não sei como ela está.*Nada foi pedido\./);
      Object.assign(cozinha, { imagem: 'com', vista_em: la(HOJE, '11:00') });
      expect([await m.volta(as(HOJE, '11:05')), await abertos()]).toEqual([[], []]);
      expect(textos(await m.toca(quem.gerente, x, 'Pedir a manutenção')).join(' ')).not.toMatch(/Pedido aberto/);
      expect(await pedidos()).toEqual([]);
    });

    it('três que param juntas: um aviso só, sem pedir o conserto de cada uma; pedida uma delas na tela, ele fecha', async () => {
      const juntas = ['Salão', 'Estoque'].map((nome, i) => umaCamera({ nome, canal: 5 + i, caixas: [], setor: null, relogio: null, vista_em: la(HOJE, '09:00'), ...SEM, quedas: [PAROU] }));
      caixa.farol.cameras.push(...juntas);
      const [x, ...mais] = await m.volta(as(HOJE, '10:05'));
      expect([mais, titulos(x), linhasDe(x)[0]]).toEqual([[], ['Ver as câmeras', 'Já vi'], '⚠️ 3 câmeras sem imagem: Loja Centro.']);
      expect(x.texto).toMatch(/Pararam juntas, sábado, 10\/07, por volta das 01:00: Cozinha, Salão e Estoque\.[^]*o gravador, a energia ou a rede/);
      expect(textos(await m.toca(quem.gerente, x, 'Ver as câmeras'))).toEqual(['Está em Configurações › Dados e câmeras › Câmeras.']);
      const p = (await aTela('10:06')).cameras.find((c: any) => c.nome === 'Salão').manutencao;
      await foto.novo('pedido_manutencao', { id: p.id, tenant_id: foto.T, unidade_id: foto.centro.id, titulo: p.titulo });
      expect([await m.volta(as(HOJE, '10:20')), await abertos()]).toEqual([[], []]);
    });

    it('a que tem imagem e o gravador não grava: avisa uma vez, o toque pede a manutenção, e três juntas são um aviso só', async () => {
      const semGravar = (medida: string) => ({ gravacao: { mais_antiga: null, medida_em: medida } });
      Object.assign(cozinha, { imagem: 'com', sem_imagem_desde: null, quedas: [], ...semGravar(la(HOJE, '06:00')) });
      const [x, ...mais] = await m.volta(as(HOJE, '10:05'));
      expect([mais, x.para, titulos(x)]).toEqual([[], 'Gerente', ['Pedir a manutenção', 'Ver as câmeras', 'Já vi']]);
      expect(linhasDe(x).slice(0, 2)).toEqual([
        '⚠️ Câmera Cozinha, Loja Centro: sem gravar.',
        'Ela tem imagem, e o gravador respondeu que não tem nenhuma gravação dela. Medido hoje, às 06:00. Confira no gravador se ela está marcada para gravar.',
      ]);
      // A medida do dia seguinte é a mesma história: nem outro aviso, nem outro pedido.
      Object.assign(cozinha, { vista_em: la('2027-07-13', '09:00'), ...semGravar(la('2027-07-13', '06:00')) });
      expect(await m.volta(as('2027-07-13', '10:05'))).toEqual([]);
      expect(textos(await m.toca(quem.gerente, x, 'Pedir a manutenção'))[1]).toMatch(/Pedido aberto\./);
      expect(await pedidos()).toMatchObject([{ titulo: 'Câmera sem gravar: Cozinha', equipamento_ref: 'Câmera 4 (Cozinha)', prioridade: 'alta' }]);
      expect([await m.volta(as('2027-07-13', '10:20')), await abertos()]).toEqual([[], []]);

      // Voltou a gravar e parou de novo: aí é outro episódio, e três juntas são um aviso só.
      Object.assign(cozinha, { vista_em: la('2027-07-14', '09:00'), gravacao: { mais_antiga: la('2027-07-13', '12:00'), medida_em: la('2027-07-14', '06:00') } });
      expect(await m.volta(as('2027-07-14', '10:05'))).toEqual([]);
      for (const c of [cozinha, ...['Salão', 'Estoque'].map((nome, i) => umaCamera({ nome, canal: 5 + i, caixas: [], setor: null, relogio: null }))]) {
        Object.assign(c, { vista_em: la('2027-07-15', '09:00'), ...semGravar(la('2027-07-15', '06:00')) });
        if (c !== cozinha) caixa.farol.cameras.push(c);
      }
      const [juntas, ...outras] = await m.volta(as('2027-07-15', '10:05'));
      expect([outras, titulos(juntas), linhasDe(juntas)[0]]).toEqual([[], ['Ver as câmeras', 'Já vi'], '⚠️ 3 câmeras sem gravar: Loja Centro.']);
      expect(juntas.texto).toMatch(/nenhuma gravação delas: Cozinha, Salão e Estoque\.[^]*o disco do gravador/);
      expect(await pedidos()).toHaveLength(1);
    });

    it('"tem câmera sem imagem?": o que o Farol viu, para o gerente sem nada do caixa, e para o presidente com todas as lojas', async () => {
      await m.escreve(quem.gerente, 'tem câmera sem imagem?', usa('conferencia_da_loja', { assuntoDaConferencia: 'cameras' }), diz('A da cozinha.'));
      const lido = m.oQueAIaLeu();
      expect(lido.cameras).toEqual(expect.arrayContaining([{ qual: 'Cozinha', situacao: 'sem imagem desde sábado, 10/07, por volta das 01:00', vezes: 'É a 3ª vez em 7 dias, sempre perto dessa hora.', manutencao: 'ainda não foi pedida, e dá para pedir agora' }]));
      expect(JSON.stringify(lido)).not.toMatch(O_QUE_E_DO_CAIXA);
      await m.escreve(quem.presidente, 'e em todas as lojas?', usa('conferencia_da_loja', { assuntoDaConferencia: 'cameras' }), diz('Só na Centro.'));
      expect(m.oQueAIaLeu().lojas).toEqual([expect.objectContaining({ loja: 'Loja Centro' }), { loja: 'Loja Norte', aviso: 'O Farol não está ligado nesta loja, e sem ele não sei como as câmeras estão. Quem liga é o presidente.' }]);
      // Sem Manutenção no perfil, ele vê e não pede; o aviso, que é para pedir, vai a quem pode.
      await m.comPerfil(quem.gerente, { manutencao: false });
      await m.escreve(quem.gerente, 'pede o conserto', usa('conferencia_da_loja', { assuntoDaConferencia: 'cameras' }), propoe('camera_manutencao', { naConferencia: {} }), diz('É com o presidente.'));
      const [visto, recusa] = m.pedidos[m.pedidos.length - 1].messages.flatMap((x: any) => (Array.isArray(x.content) ? x.content : [])).filter((x: any) => x.type === 'tool_result').map((x: any) => JSON.parse(x.content));
      expect([visto.cameras[0].manutencao, recusa]).toEqual(['ainda não foi pedida: quem pede é o presidente, ou um gerente com Manutenção no perfil', expect.objectContaining({ motivo: 'perfil', erro: expect.stringMatching(/Este perfil não abre pedidos de manutenção/) })]);
      expect((await m.volta(as(HOJE, '10:05'))).map((l) => l.para)).toEqual(['Dona']);
      expect(await pedidos()).toEqual([]);
    });

    it('a empresa em que só o presidente cuida das câmeras: o gerente não recebe, não lê e não pede, nem pelo aviso que já tinha', async () => {
      const [x] = await m.volta(as(HOJE, '10:05'));
      expect(x.para).toBe('Gerente');
      await comGerenteDeFora();
      expect(textos(await m.toca(quem.gerente, x, 'Pedir a manutenção')).join(' ')).not.toMatch(/Pedido aberto/);
      await m.soOsAvisos(AVISOS_DA_CAMERA, ['camera_sem_imagem']);
      const sairam = await m.volta(as(HOJE, '10:20'));
      expect(sairam.map((l) => [l.para, linhasDe(l)[0]])).toEqual([['Dona', '⚠️ Câmera Cozinha, Loja Centro: sem imagem.']]);
      await m.escreve(quem.gerente, 'e as câmeras?', usa('conferencia_da_loja', { assuntoDaConferencia: 'cameras' }), diz('É com o presidente.'));
      expect(m.oQueAIaLeu()).toMatchObject({ erro: 'Nesta empresa, quem cuida das câmeras é o presidente.', motivo: 'perfil' });
      expect(await pedidos()).toEqual([]);
      await m.toca(quem.presidente, sairam[0], 'Pedir a manutenção');
      expect(await pedidos()).toMatchObject([{ quem: quem.presidente.colaboradorId }]);
    });

    it('sem a chave, sem a ligação ou com a ligação de outra empresa, nada é lido do Farol nem avisado', async () => {
      const voltar = mexerNasChaves('', ['CAIXA_CONFERIDO']);
      try {
        expect(await m.volta(as(HOJE, '10:05'))).toEqual([]);
        await m.escreve(quem.presidente, 'e as câmeras?', diz('Isso eu não tenho aqui.'));
        expect([m.acoesOferecidas().includes('camera_manutencao'), JSON.stringify(m.pedidos).includes('camera_manutencao')]).toEqual([false, false]);
      } finally {
        voltar();
      }
      await foto.q(`update integracao_token_loja set revogado_em = now() where tenant_id = $1`, [foto.T]);
      expect(await m.volta(as(HOJE, '10:20'))).toEqual([]);
      expect(caixa.farol.chamadas).toEqual([]);
    });
  });
}
