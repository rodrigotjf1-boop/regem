import { randomUUID } from 'node:crypto';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { FOTO, HOJE, LojaDeTeste, abrirALoja, codigo, em, insere, novo } from './a-loja-de-teste.teste-spec';
import { Lugar, LugarDaPlaca } from './cameras.regras';
import type { MudarCamerasDto } from './dto/cameras.dto';
import type { ListaDaGerencia, ListaDoPresidente } from './pedidos-leitura.service';
import { faixaDoDesenho, listaDoDesenho, noDesenho, pecasDoDesenho, quadroDoDesenho } from './prototipo.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CÂMERAS DA LOJA com o banco (CD2): as duas lojas do protótipo pela porta de verdade; o que o servidor recusa antes de gravar; cada acerto pelo
// toque repetido, pelo cruzado e por quem não pode; e o pedido de uma gravação, que lê daqui por quantos dias o gravador guarda.

type Corpo = Omit<MudarCamerasDto, 'versao'>;
/** Uma loja certa, para mudar o que o teste quer. */
const corpo = (d: Partial<Corpo> = {}): Corpo => ({
  tem: true, cameras: [{ lugar: 'salao', mostra: 'Mesas', pegaPorta: false }], quem: [{ papel: 'empresa', nome: 'Vigia Boa' }], placas: [{ lugar: 'entrada', postaEm: '2027-01-10' }],
  guardaDias: 30, som: false, avisoDocumentoId: null, ...d,
});
/** Os primeiros bytes de um vídeo MP4: o servidor conhece o arquivo por eles, nunca pelo nome. */
const VIDEO = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(64)]);
const FOTO_JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(64)]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF');

export function provaDasCameras(url: () => string): void {
  describe('as câmeras de cada loja', () => {
    let l: LojaDeTeste;
    let jaNaTrilha = 0;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    beforeEach(async () => {
      for (const t of ['dados_camera', 'dados_camera_quem', 'dados_camera_placa', 'dados_camera_loja', 'dados_ajuste', 'dados_pedido']) await l.q(`delete from ${t} where tenant_id = $1`, [l.T]);
      jaNaTrilha = (await l.trilha(l.CENTRO)).length;
    });
    /** O que este teste deixou na trilha da Loja Centro: ela não se apaga entre um e outro. */
    const trilha = async () => (await l.trilha(l.CENTRO)).slice(jaNaTrilha);

    const ver = (u = l.paulo, unidade: string | null = null, lojaId?: string, agora = HOJE) => l.cameras.ver(u, unidade, lojaId, agora);
    const daLoja = async (lojaId: string, u = l.paulo) => (await ver(u, null, lojaId)).loja!;
    /** "Mudar" › "Salvar", com a versão de agora. */
    const mudar = async (lojaId: string, d: Partial<Corpo> = {}, u = l.paulo, agora = HOJE) =>
      l.cameras.mudar(u, u === l.paulo ? null : u.unidadeId ?? null, { ...corpo(d), lojaId, versao: (await versao(lojaId)) } as MudarCamerasDto, agora);
    const versao = async (lojaId: string): Promise<number> => Number((await l.q(`select versao from dados_camera_loja where unidade_id = $1`, [lojaId]))[0]?.versao ?? 0);
    const acertar = (lojaId: string, d: Record<string, unknown>, foto?: Buffer, u = l.paulo) =>
      l.cameras.acertar(u, u === l.paulo ? null : u.unidadeId ?? null, { lojaId, feitoEm: '2027-05-19', ...d } as any, foto && { buffer: foto }, HOJE);
    const linhas = (tabela: string, lojaId = l.CENTRO) => l.q(`select * from ${tabela} where unidade_id = $1 order by criado_em`, [lojaId]);
    const vazio = async () => {
      for (const t of ['dados_camera_loja', 'dados_camera', 'dados_camera_quem', 'dados_camera_placa']) expect([t, (await l.q(`select 1 from ${t} where tenant_id = $1`, [l.T])).length]).toEqual([t, 0]);
    };
    const documento = async (d: Record<string, unknown> = {}): Promise<string> =>
      (await insere(l.pool, 'documento_controlado', { tenant_id: l.T, unidade_id: null, tipo: 'comunicado', titulo: 'Aviso das câmeras', estado: 'vigente', publicado_em: em('2027-05-01', '10:00'), ...d })).id;

    it('quem ainda não respondeu: a tela pergunta, a leitura não grava nada, e a loja aberta é a que mais precisa de alguém', async () => {
      const r = await ver();
      expect(r).toMatchObject({
        papel: 'presidente', lojas: [{ id: l.CENTRO, nome: 'Loja Centro', hoje: '2027-05-19', situacao: 'sem_resposta', acertos: 0 }, { id: l.NORTE, situacao: 'sem_resposta', acertos: 0 }],
        loja: {
          id: l.CENTRO, versao: 0, tem: null, onde: 'Loja Centro · ninguém conferiu ainda', situacao: 'sem_resposta', acertar: [], deNovo: 6, faixa: { titulo: 'Esta loja tem câmera?' },
          lei: { situacao: 'sem_cidade', lidaEm: null }, estado: { cameras: [], quem: [], placas: [], guardaDias: null, som: null, avisoDocumentoId: null },
        },
      });
      await vazio();
      // Com uma certa e a outra com o que acertar, abre a que tem o que acertar.
      await mudar(l.CENTRO);
      await mudar(l.NORTE, { som: true });
      const depois = await ver();
      expect([depois.lojas.map((x) => [x.situacao, x.acertos]), depois.loja!.id]).toEqual([[['certa', 0], ['acertar', 1]], l.NORTE]);
      expect((await ver(l.paulo, l.CENTRO)).lojas.map((x) => x.id)).toEqual([l.CENTRO]);
    });

    it('as duas lojas do protótipo, pela porta: a faixa, os acertos, as câmeras, a placa e o combinado saem iguais aos do desenho', async () => {
      const outroPaulo = await l.equipe('Paulo Dias', null);
      type Cam = { cams: [string, string, string, string][]; veem: string[]; dias: number; som: boolean; placas: [string, string][]; conf: string };
      const CAM = noDesenho<Record<'norte' | 'centro', Cam>>('CAM');
      const LUGAR: Record<string, Lugar> = { Salão: 'salao', Caixa: 'caixa', Corredor: 'corredor', Estoque: 'estoque', Cozinha: 'cozinha', 'Porta dos fundos': 'fundos' };
      const PLACA: Record<string, LugarDaPlaca> = { 'Na entrada': 'entrada', 'Na porta dos fundos': 'fundos' };
      const QUEM: Record<string, Corpo['quem'][number]> = {
        você: { papel: 'equipe', colaboradorId: l.paulo.colaboradorId }, Paulo: { papel: 'equipe', colaboradorId: outroPaulo }, Marina: { papel: 'equipe', colaboradorId: l.marina.colaboradorId },
        'o técnico que instalou': { papel: 'instalou' },
      };
      for (const [k, lojaId] of [['norte', l.NORTE], ['centro', l.CENTRO]] as const) {
        const d = CAM[k];
        // "Pega a porta do vestiário" entra sem a marca: o servidor lê o texto e marca a câmera para virar.
        await mudar(lojaId, {
          cameras: d.cams.map(([nome, mostra]) => ({ lugar: LUGAR[nome], mostra, pegaPorta: false })), quem: d.veem.map((v) => QUEM[v]), guardaDias: d.dias, som: d.som,
          placas: d.placas.map(([onde, postaEm]) => ({ lugar: PLACA[onde], postaEm })),
        });
        await l.q(`update dados_camera_loja set conferida_em = $2 where unidade_id = $1`, [lojaId, d.conf]);
        const pecas = pecasDoDesenho('renderCam', { 'k-loja': k });
        const r = await daLoja(lojaId);
        expect(r.faixa).toEqual(faixaDoDesenho(pecas['k-faixa']));
        expect(r.acertar.map((a) => ({ titulo: a.titulo, texto: a.detalhe, tom: null, marca: a.botao }))).toEqual(listaDoDesenho(pecas['k-pede']));
        expect(r.cameras.map(({ id: _, foto: __, ...x }) => x)).toEqual(listaDoDesenho(pecas['k-cams']));
        expect(r.placas.map(({ id: _, foto: __, ...x }) => x)).toEqual(listaDoDesenho(pecas['k-placa']));
        const semAEquipe = (x: { rotulo: string }[]) => x.filter((y) => y.rotulo !== 'A equipe sabe');
        expect(semAEquipe(r.combinado)).toEqual(semAEquipe(quadroDoDesenho(pecas['k-comb'])));
        expect(r.onde).toBe(pecas['k-onde']);
      }
      expect((await ver()).lojas.map((x) => [x.nome, x.acertos])).toEqual([['Loja Centro', 1], ['Loja Norte', 4]]);
    });

    it('câmera em banheiro, vestiário ou provador é recusada com o motivo, antes de qualquer gravação; a que pega a porta entra marcada', async () => {
      const recusa = async (d: Partial<Corpo>, code: string): Promise<string> => {
        const e: any = await mudar(l.CENTRO, d).then(() => null, (x) => x);
        expect([JSON.stringify(d), e?.getStatus?.(), e?.getResponse?.().code]).toEqual([JSON.stringify(d), 400, code]);
        return e.getResponse().message;
      };
      const camera = (c: Partial<Corpo['cameras'][number]>): Partial<Corpo> => ({ cameras: [{ lugar: 'corredor', pegaPorta: false, ...c }] });
      expect(await recusa(camera({ lugar: 'outro', nome: 'Banheiro da equipe' }), 'LUGAR_INTIMO')).toMatch(/^Câmera em banheiro não pode, nem para achar quem pegou alguma coisa\. A Justiça do Trabalho condena/);
      expect(await recusa(camera({ mostra: 'Dentro do vestiário' }), 'LUGAR_INTIMO')).toMatch(/^Câmera em vestiário não pode/);
      await recusa(camera({ nome: 'PROVADOR', pegaPorta: true }), 'LUGAR_INTIMO');
      await recusa(camera({ mostra: 'rtsp://192.0.2.7/canal1' }), 'SEM_ENDERECO');
      await recusa({ quem: [{ papel: 'instalou', nome: 'Beto, senha 1234' }] }, 'SEM_ENDERECO');
      await recusa(camera({ lugar: 'outro' }), 'FALTA_O_NOME');
      await recusa(camera({ lugar: 'outro', nome: '  ' }), 'FALTA_O_NOME');
      await recusa({ tem: false }, 'NAO_CABE');
      for (const quem of [{ papel: 'equipe' as const }, { papel: 'instalou' as const, colaboradorId: l.marina.colaboradorId }, { papel: 'equipe' as const, colaboradorId: l.marina.colaboradorId, nome: 'Outra' }]) {
        await recusa({ quem: [quem] }, 'NAO_CABE');
      }
      for (const postaEm of ['2027-05-20', '1999-12-31']) await recusa({ placas: [{ lugar: 'entrada', postaEm }] }, 'DIA_INVALIDO');
      await vazio();
      expect(await trilha()).toEqual([]);

      await mudar(l.CENTRO, camera({ mostra: 'Pega a porta do banheiro' }));
      expect(await linhas('dados_camera')).toMatchObject([{ lugar: 'corredor', pega_porta: true, virada_em: null }]);
      expect((await daLoja(l.CENTRO)).acertar.map((a) => [a.tipo, a.detalhe])).toEqual([['virei', 'Ela pega a porta do banheiro']]);
    });

    it('salvar conta como conferência, e só vale sobre o que a pessoa viu: a tela velha, os dois ao mesmo tempo e o mesmo toque de novo', async () => {
      const d = { ...corpo(), lojaId: l.CENTRO } as MudarCamerasDto;
      await expect(l.cameras.mudar(l.paulo, null, { ...d, versao: 0 }, HOJE)).resolves.toEqual({ versao: 1 });
      expect((await linhas('dados_camera_loja'))[0]).toMatchObject({ tem_camera: true, guarda_dias: 30, som: false, versao: 1, conferida_por: l.paulo.colaboradorId, conferida_por_nome: 'Paulo Reis' });
      expect((await daLoja(l.CENTRO)).onde).toBe('Loja Centro · conferida em 19/05/2027');
      // O mesmo "Salvar" de novo, com a tela de antes: nada muda, e ninguém vê recusa.
      await expect(l.cameras.mudar(l.paulo, null, { ...d, versao: 0 }, HOJE)).resolves.toEqual({ versao: 1 });
      await expect(l.cameras.mudar(l.paulo, null, { ...d, versao: 0, som: true }, HOJE)).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
      const r = await l.juntas(
        [`select 1 from dados_camera_loja where unidade_id = $1 for update`, [l.CENTRO]],
        () => l.cameras.mudar(l.paulo, null, { ...d, versao: 1, guardaDias: 15 }, HOJE), () => l.cameras.mudar(l.marina, l.CENTRO, { ...d, versao: 1, guardaDias: 60 }, HOJE),
      );
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject(codigo('MUDOU'));
      expect(await versao(l.CENTRO)).toBe(2);
      expect((await linhas('dados_camera')).filter((c) => !c.saiu_em)).toHaveLength(1);
      // A trilha tem uma linha por mudança de verdade, com a loja e sem nome de ninguém.
      const t = await trilha();
      expect(t.map((x) => [x.acao, x.tipo, x.unidade_id])).toEqual([['dados.cameras', 'lgpd', l.CENTRO], ['dados.cameras', 'lgpd', l.CENTRO]]);
      expect(JSON.stringify(t)).not.toMatch(/Vigia|Paulo|Marina|Mesas/);
    });

    it('a primeira resposta de duas pessoas ao mesmo tempo cria uma loja só, e a segunda vê a da primeira', async () => {
      const d = { ...corpo(), lojaId: l.CENTRO, versao: 0 } as MudarCamerasDto;
      const r = await Promise.allSettled([l.cameras.mudar(l.paulo, null, d, HOJE), l.cameras.mudar(l.marina, l.CENTRO, { ...d, guardaDias: 45 }, HOJE)]);
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await linhas('dados_camera')).toHaveLength(1);
      expect(await versao(l.CENTRO)).toBe(1);
    });

    it('o que sai da lista sai com o dia, e a foto é da câmera naquele lugar', async () => {
      await mudar(l.CENTRO, {
        cameras: [{ lugar: 'corredor', mostra: 'Pega a porta do vestiário', pegaPorta: false }, { lugar: 'caixa', nome: 'Caixa 2', pegaPorta: true }, { lugar: 'salao', pegaPorta: true }],
        quem: [{ papel: 'equipe', colaboradorId: l.marina.colaboradorId }, { papel: 'instalou', nome: 'Beto' }], placas: [{ lugar: 'entrada', postaEm: '2027-01-10' }],
      });
      for (const c of await linhas('dados_camera')) await acertar(l.CENTRO, { tipo: 'virei', alvo: c.id }, FOTO);
      await acertar(l.CENTRO, { tipo: 'placa', alvo: 'fundos', feitoEm: '2027-05-18' }, FOTO_JPG);
      const antes = (await daLoja(l.CENTRO)).estado;
      const [salao, caixa, corredor] = antes.cameras;
      expect(antes.cameras.map((c) => [c.lugar, c.nome, c.mostra, c.pegaPorta])).toEqual([['salao', null, null, false], ['caixa', 'Caixa 2', null, false], ['corredor', null, null, false]]);
      expect((await daLoja(l.CENTRO)).cameras.map((c) => !!c.foto)).toEqual([true, true, true, false]);
      const [marina] = antes.quem.filter((q) => q.papel === 'equipe');
      // A do salão fica, a do caixa muda de lugar, a do corredor sai; a placa dos fundos também; e o técnico vira empresa.
      await mudar(l.CENTRO, {
        cameras: [{ ...salao, mostra: 'Mesas' }, { ...caixa, lugar: 'estoque' }], quem: [{ papel: 'equipe', colaboradorId: marina.colaboradorId }, { papel: 'empresa', nome: 'Vigia Boa' }],
        placas: antes.placas.filter((p) => p.lugar === 'entrada'),
      });
      const cameras = await linhas('dados_camera');
      expect(cameras.map((c) => [c.lugar, !!c.saiu_em]).sort()).toEqual([['corredor', true], ['estoque', false], ['salao', false]]);
      expect((await daLoja(l.CENTRO)).cameras.map((c) => [c.titulo, !!c.foto])).toEqual([['Salão', true], ['Caixa 2', false], ['Banheiro e vestiário', false]]);
      expect((await linhas('dados_camera_quem')).map((q) => [q.papel, q.nome, !!q.saiu_em]).sort()).toEqual([['empresa', 'Vigia Boa', false], ['equipe', null, false], ['instalou', 'Beto', true]]);
      expect((await linhas('dados_camera_placa')).map((p) => [p.lugar, !!p.saiu_em]).sort()).toEqual([['entrada', false], ['fundos', true]]);
      const fotos = await l.q(`select camera_id, placa_id from dados_anexo where tenant_id = $1`, [l.T]);
      expect(fotos).toEqual([{ camera_id: salao.id, placa_id: null }]);
      // A câmera que já saiu, ou que é de outra loja, não volta pelo id.
      await expect(mudar(l.CENTRO, { cameras: [{ ...corredor }] })).rejects.toMatchObject(codigo('SAIU_DA_LISTA'));
      await expect(mudar(l.NORTE, { cameras: [{ ...salao }] })).rejects.toMatchObject(codigo('SAIU_DA_LISTA'));
    });

    it('cada acerto: feito uma vez, com o dia e a foto; o toque repetido e o de quem chegou depois não mudam nada', async () => {
      await mudar(l.CENTRO, {
        cameras: [{ lugar: 'corredor', mostra: 'Pega a porta do vestiário', pegaPorta: false }, { lugar: 'fundos', pegaPorta: false }], quem: [{ papel: 'instalou', nome: 'Beto' }, { papel: 'empresa', nome: 'Vigia Boa' }],
        guardaDias: 90, som: true,
      });
      const [camera] = await linhas('dados_camera');
      const [tecnico, empresa] = (await daLoja(l.CENTRO)).estado.quem.filter((q) => q.papel !== 'equipe').sort((a) => (a.papel === 'instalou' ? -1 : 1));
      const passos: [Record<string, unknown>, Buffer | undefined][] = [
        [{ tipo: 'virei', alvo: camera.id, feitoEm: '2027-05-18' }, FOTO], [{ tipo: 'acesso', alvo: tecnico.id }, undefined], [{ tipo: 'gravador', dias: 30 }, undefined], [{ tipo: 'som' }, undefined],
        [{ tipo: 'placa', alvo: 'fundos' }, FOTO_JPG],
      ];
      for (const [i, [d, foto]] of passos.entries()) {
        await expect(acertar(l.CENTRO, d, foto)).resolves.toEqual({ versao: i + 2, meses: 6 });
        await expect(acertar(l.CENTRO, d, foto, l.marina)).resolves.toEqual({ versao: i + 2, meses: 6 });
      }
      const r = await daLoja(l.CENTRO);
      expect([r.situacao, r.acertar]).toEqual(['certa', []]);
      expect((await linhas('dados_camera')).find((c) => c.id === camera.id)).toMatchObject({ pega_porta: false, mostra: null });
      expect((await l.q(`select virada_em::text from dados_camera where id = $1`, [camera.id]))[0].virada_em).toBe('2027-05-18');
      expect((await linhas('dados_camera_loja'))[0]).toMatchObject({ guarda_dias: 30, som: false });
      // A empresa que vigia não é um acerto: ela sai pela lista.
      await expect(acertar(l.CENTRO, { tipo: 'acesso', alvo: empresa.id })).rejects.toMatchObject(codigo('NAO_CABE'));

      // A foto: guardada cifrada, aberta inteira, e a nova toma o lugar da antiga.
      const daCamera = async () => (await l.q(`select id, conteudo, mime, bytes from dados_anexo where camera_id = $1`, [camera.id]))[0];
      const primeira = await daCamera();
      expect(Buffer.from(primeira.conteudo).includes(FOTO.subarray(0, 8))).toBe(false);
      expect(await l.cameras.foto(l.paulo, null, primeira.id)).toEqual({ nome: 'foto-da-camera.png', mime: 'image/png', bytes: FOTO });
      await acertar(l.CENTRO, { tipo: 'virei', alvo: camera.id }, FOTO_JPG);
      const segunda = await daCamera();
      expect([segunda.mime, segunda.id !== primeira.id, await versao(l.CENTRO)]).toEqual(['image/jpeg', true, 6]);
      await expect(l.cameras.foto(l.paulo, null, primeira.id)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
      expect((await trilha()).slice(1).map((x) => [x.acao, x.detalhe.acerto, x.detalhe.dia])).toEqual([
        ['dados.camera_acertou', 'virei', '2027-05-18'], ['dados.camera_acertou', 'acesso', '2027-05-19'], ['dados.camera_acertou', 'gravador', '2027-05-19'],
        ['dados.camera_acertou', 'som', '2027-05-19'], ['dados.camera_acertou', 'placa', '2027-05-19'],
      ]);
    });

    it('o acerto que não cabe é recusado antes de gravar: o dia, o arquivo, o alvo e o combinado que mudou no meio', async () => {
      await expect(acertar(l.CENTRO, { tipo: 'som' })).rejects.toMatchObject(codigo('RESPONDA_ANTES'));
      await vazio();
      await mudar(l.CENTRO, { cameras: [{ lugar: 'corredor', pegaPorta: true }], guardaDias: 90, som: null });
      const [camera] = await linhas('dados_camera');
      const errados: [Record<string, unknown>, Buffer | undefined, string][] = [
        [{ tipo: 'virei', alvo: camera.id, feitoEm: '2027-05-20' }, undefined, 'DIA_INVALIDO'], [{ tipo: 'virei', alvo: camera.id }, VIDEO, 'ARQUIVO_INVALIDO'],
        [{ tipo: 'virei', alvo: camera.id }, PDF, 'ARQUIVO_INVALIDO'], [{ tipo: 'virei', alvo: camera.id }, Buffer.from('oi'), 'ARQUIVO_INVALIDO'], [{ tipo: 'virei', alvo: camera.id, dias: 30 }, undefined, 'NAO_CABE'],
        [{ tipo: 'virei' }, undefined, 'CORPO_INVALIDO'], [{ tipo: 'virei', alvo: 'corredor' }, undefined, 'CORPO_INVALIDO'], [{ tipo: 'virei', alvo: randomUUID() }, undefined, 'SAIU_DA_LISTA'],
        [{ tipo: 'acesso', alvo: randomUUID() }, undefined, 'SAIU_DA_LISTA'], [{ tipo: 'placa', alvo: 'outro' }, undefined, 'CORPO_INVALIDO'], [{ tipo: 'gravador' }, undefined, 'NAO_CABE'],
        [{ tipo: 'gravador', dias: 30, alvo: 'x1' }, undefined, 'CORPO_INVALIDO'], [{ tipo: 'gravador', dias: 60 }, undefined, 'MUDOU'], [{ tipo: 'gravador', dias: 30 }, FOTO, 'NAO_CABE'],
        [{ tipo: 'som' }, undefined, 'NAO_CABE'],
      ];
      for (const [d, foto, code] of errados) await expect(acertar(l.CENTRO, d, foto)).rejects.toMatchObject(codigo(code));
      expect([await versao(l.CENTRO), (await linhas('dados_camera'))[0].pega_porta, (await l.q(`select 1 from dados_anexo where tenant_id = $1 and camera_id is not null`, [l.T])).length]).toEqual([1, true, 0]);
    });

    it('"está tudo certo" só vale com a loja certa; o mesmo toque de novo não conta duas vezes', async () => {
      const conferi = (v: number, u = l.paulo, agora = HOJE) => l.cameras.conferi(u, u === l.paulo ? null : u.unidadeId ?? null, { lojaId: l.CENTRO, versao: v }, agora);
      await expect(conferi(0)).rejects.toMatchObject(codigo('RESPONDA_ANTES'));
      await mudar(l.CENTRO, { som: true });
      await expect(conferi(1)).rejects.toMatchObject(codigo('FALTA_ACERTAR'));
      await acertar(l.CENTRO, { tipo: 'som' });
      const depois = em('2027-11-20', '10:00');
      expect((await ver(l.paulo, null, l.CENTRO, depois)).loja).toMatchObject({ situacao: 'perguntar', faixa: { titulo: 'Ainda é assim?' } });
      await expect(conferi(2, l.marina, depois)).resolves.toEqual({ versao: 3, meses: 6 });
      await expect(conferi(2, l.marina, depois)).resolves.toEqual({ versao: 3, meses: 6 });
      await expect(conferi(2, l.paulo, depois)).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
      expect((await ver(l.paulo, null, l.CENTRO, depois)).loja).toMatchObject({ situacao: 'certa', onde: 'Loja Centro · conferida em 20/11/2027' });
      expect((await trilha()).at(-1)).toMatchObject({ acao: 'dados.camera_conferiu', actor_id: l.marina.colaboradorId });
    });

    it('quem vê: a pessoa que saiu da loja vira um acerto, e o nome vem do cadastro', async () => {
      const caio = await l.equipe('Caio Nunes', l.CENTRO);
      await mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: caio }] });
      expect((await daLoja(l.CENTRO)).combinado[0]).toEqual({ rotulo: 'Quem vê', valor: 'Caio' });
      await l.q(`update colaborador set status = 'desligado', deleted_at = now() where id = $1`, [caio]);
      const r = await daLoja(l.CENTRO);
      expect(r.acertar.map((a) => [a.tipo, a.titulo, a.detalhe])).toEqual([['acesso', 'Tirar o acesso de Caio Nunes', 'Saiu da loja e ainda está na lista']]);
      expect(r.opcoes.equipe.map((x) => x.id)).not.toContain(caio);
      // Quem já está na lista pode ficar nela ao salvar outra coisa; quem saiu não entra de novo.
      await expect(mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: caio }], guardaDias: 15 })).resolves.toEqual({ versao: 2 });
      await acertar(l.CENTRO, { tipo: 'acesso', alvo: r.acertar[0].alvo });
      await expect(mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: caio }] })).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      await expect(mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: l.vizinho.colaboradorId }] })).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
    });

    it('a equipe sabe: conta quem trabalha na loja e confirmou a versão que vale; o documento que saiu do ar pede outro', async () => {
      const aviso = await documento();
      const outro = await documento({ titulo: 'Do Norte', unidade_id: l.NORTE });
      const rascunho = await documento({ titulo: 'Rascunho', estado: 'rascunho' });
      const [ana, davi] = [await l.equipe('Ana Reis', l.CENTRO), await l.equipe('Davi Luz', l.CENTRO)];
      const confirmou = (quem: string, versaoDoAviso = 1) => insere(l.pool, 'ciencia', { tenant_id: l.T, colaborador_id: quem, documento_id: aviso, versao: versaoDoAviso });
      await mudar(l.CENTRO);
      expect((await daLoja(l.CENTRO)).combinado.find((x) => x.rotulo === 'A equipe sabe')).toMatchObject({ valor: 'Falta escolher o aviso' });
      expect((await daLoja(l.CENTRO)).opcoes.avisos).toEqual([{ id: aviso, titulo: 'Aviso das câmeras' }]);
      for (const id of [outro, rascunho, randomUUID()]) await expect(mudar(l.CENTRO, { avisoDocumentoId: id })).rejects.toMatchObject(codigo('AVISO_NAO_ENCONTRADO'));
      await mudar(l.CENTRO, { avisoDocumentoId: aviso });
      const sabe = async () => (await daLoja(l.CENTRO)).combinado.find((x) => x.rotulo === 'A equipe sabe')!;
      const total = Number((await l.q(`select count(*)::int as n from colaborador where unidade_id = $1 and deleted_at is null`, [l.CENTRO]))[0].n);
      expect(await sabe()).toEqual({ rotulo: 'A equipe sabe', valor: `0 de ${total} confirmaram`, nota: 'Aviso das câmeras' });
      await confirmou(ana);
      await confirmou(davi, 0); // a versão de antes não conta
      await confirmou(l.nilo.colaboradorId as string); // é da outra loja
      expect((await sabe()).valor).toBe(`1 de ${total} confirmaram`);
      await l.q(`update documento_controlado set estado = 'arquivado' where id = $1`, [aviso]);
      expect((await sabe()).valor).toBe('Falta escolher o aviso');
      expect((await daLoja(l.CENTRO)).estado.avisoDocumentoId).toBeNull();
      await l.q(`update colaborador set deleted_at = now() where id = any($1)`, [[ana, davi]]);
    });

    it('quem pode: o gerente cuida da loja dele quando o ajuste deixa; a outra loja, a outra empresa e o suporte, não', async () => {
      const rosa = await l.equipe('Rosa Lima', l.NORTE);
      await mudar(l.NORTE, { cameras: [{ lugar: 'caixa', pegaPorta: true }] });
      const [doNorte] = await linhas('dados_camera', l.NORTE);
      await acertar(l.NORTE, { tipo: 'virei', alvo: doNorte.id }, FOTO);
      const fotoDoNorte = (await daLoja(l.NORTE)).cameras[0].foto!;

      const r = await ver(l.marina, l.CENTRO);
      expect([r.papel, r.lojas.map((x) => x.id), r.loja!.id]).toEqual(['gerente', [l.CENTRO], l.CENTRO]);
      const daLista = r.loja!.opcoes.equipe.map((x) => x.id);
      expect(daLista).toEqual(expect.arrayContaining([l.marina.colaboradorId, l.paulo.colaboradorId]));
      for (const id of [rosa, l.nilo.colaboradorId, l.vizinho.colaboradorId]) expect(daLista).not.toContain(id);
      expect(JSON.stringify(r)).not.toMatch(/Rosa|Nilo|Norte/);
      await expect(mudar(l.CENTRO, {}, l.marina)).resolves.toEqual({ versao: 1 });
      await expect(mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: rosa }] }, l.marina)).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
      // A pessoa de outra loja que o presidente pôs segue na lista quando a gerente salva outra coisa.
      await mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: rosa }] });
      await expect(mudar(l.CENTRO, { quem: [{ papel: 'equipe', colaboradorId: rosa }], guardaDias: 15 }, l.marina)).resolves.toEqual({ versao: 3 });

      const naLojaDoOutro: [string, () => Promise<unknown>][] = [
        ['ver', () => l.cameras.ver(l.marina, l.CENTRO, l.NORTE, HOJE)], ['mudar', () => mudar(l.NORTE, {}, l.marina)], ['acertar', () => acertar(l.NORTE, { tipo: 'som' }, undefined, l.marina)],
        ['conferi', () => l.cameras.conferi(l.marina, l.CENTRO, { lojaId: l.NORTE, versao: 1 }, HOJE)],
      ];
      for (const [, fazer] of naLojaDoOutro) await expect(fazer()).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      await expect(l.cameras.foto(l.marina, l.CENTRO, fotoDoNorte)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
      await expect(l.cameras.foto(l.vizinho, null, fotoDoNorte)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
      await expect(l.cameras.ver(l.vizinho, null, l.CENTRO, HOJE)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
      expect((await l.cameras.ver(l.vizinho, null, undefined, HOJE)).lojas.map((x) => x.id)).toEqual([l.DA_OUTRA]);

      const tudo = (u: LojaDeTeste['marina'], unidade: string | null): [string, () => Promise<unknown>][] => [
        ['ver', () => l.cameras.ver(u, unidade, undefined, HOJE)], ['mudar', () => l.cameras.mudar(u, unidade, { ...corpo(), versao: 3 } as MudarCamerasDto, HOJE)],
        ['acertar', () => l.cameras.acertar(u, unidade, { tipo: 'som', feitoEm: '2027-05-19' }, undefined, HOJE)], ['conferi', () => l.cameras.conferi(u, unidade, { versao: 3 }, HOJE)],
        ['foto', () => l.cameras.foto(u, unidade, fotoDoNorte)], ['placa', () => l.cameras.placa(u)],
      ];
      await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, gerente_cameras: false });
      for (const [nome, fazer] of tudo(l.marina, l.CENTRO)) await expect(fazer().then(() => nome)).rejects.toMatchObject(codigo('CAMERAS_DO_PRESIDENTE'));
      for (const [nome, fazer] of tudo(l.suporte, l.CENTRO)) await expect(fazer().then(() => nome)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      await expect(ver()).resolves.toMatchObject({ papel: 'presidente' });
      expect(await versao(l.CENTRO)).toBe(3);
    });

    it('a placa sai para quem cuida das câmeras, num PDF', async () => {
      const p = await l.cameras.placa(l.marina);
      expect([p.nome, p.mime, p.bytes.subarray(0, 5).toString()]).toEqual(['placa-das-cameras-30x30cm.pdf', 'application/pdf', '%PDF-']);
    });

    it('os ajustes valem na hora: os dias combinados e de quantos em quantos meses se pergunta', async () => {
      await mudar(l.CENTRO, { guardaDias: 45 }, l.paulo, em('2027-03-01', '10:00'));
      expect((await daLoja(l.CENTRO)).acertar).toMatchObject([{ tipo: 'gravador', dias: 30, titulo: 'Guardar 30 dias, e não 45' }]);
      await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, guarda_imagem_dias: 60, perguntar_meses: 3 });
      expect(await daLoja(l.CENTRO)).toMatchObject({ situacao: 'certa', acertar: [], deNovo: 3 });
      expect((await ver(l.paulo, null, l.CENTRO, em('2027-06-01', '10:00'))).loja!.situacao).toBe('perguntar');
    });

    it('a placa é lei na cidade da loja: São Paulo e Minas dizem a lei; as outras, que falta confirmar', async () => {
      const lei = async (cidade: string, uf: string) => {
        await l.q(`delete from cardapio_config where tenant_id = $1`, [l.T]);
        await insere(l.pool, 'cardapio_config', { tenant_id: l.T, unidade_id: l.CENTRO, token: randomUUID(), end_cidade: cidade, end_estado: uf });
        return (await daLoja(l.CENTRO)).lei;
      };
      expect(await lei('São Paulo', 'SP')).toMatchObject({ situacao: 'lei', nome: 'Lei 13.541/2003 e Decreto 43.236/2003, da cidade de São Paulo', lidaEm: '27/12/2026' });
      expect(await lei('Uberlândia', 'MG')).toMatchObject({ situacao: 'lei', nome: 'Lei 15.435/2005, de Minas Gerais' });
      expect(await lei('Campinas', 'SP')).toMatchObject({ situacao: 'confirmar', nome: null, lidaEm: null });
      await l.q(`delete from cardapio_config where tenant_id = $1`, [l.T]);
    });

    describe('o que as outras partes leem daqui', () => {
      const lista = async () => (await l.leitura.listar(l.paulo, null, {}, HOJE)) as ListaDoPresidente;
      const daGerencia = async (u = l.marina, loja = l.CENTRO) => (await l.leitura.listar(u, loja, {}, HOJE)) as ListaDaGerencia;
      const gravacao = (d: Record<string, unknown> = {}) => novo({ quer: 'gravacao', nome: 'Fabiana Luz', gravadoDia: '2027-05-15', ...d });

      it('a gravação pedida leva os dias do gravador desta loja; dizer outros é recusado, e o prazo do pedido já anotado não muda', async () => {
        await mudar(l.CENTRO, { guardaDias: 45 });
        const d = gravacao();
        const a = await l.pedidos.criar(l.marina, l.CENTRO, d, HOJE);
        expect(await l.pedido(a.id)).toMatchObject({ guarda_dias: 45 });
        await expect(l.pedidos.criar(l.marina, l.CENTRO, gravacao({ guardaDias: 30 }), HOJE)).rejects.toMatchObject(codigo('GUARDA_DAS_CAMERAS', { dias: 45 }));
        expect(await l.pedido((await l.pedidos.criar(l.marina, l.CENTRO, gravacao({ guardaDias: 45, nome: 'Otto Braga' }), HOJE)).id)).toMatchObject({ guarda_dias: 45 });
        expect((await lista()).guarda).toEqual([{ lojaId: l.CENTRO, dias: 45, registrado: true }]);
        expect((await daGerencia()).guarda).toEqual([{ lojaId: l.CENTRO, dias: 45, registrado: true }]);
        // O gravador foi ajustado: o pedido anotado segue com o prazo do dia dele, e o mesmo diálogo enviado de novo o encontra.
        await acertar(l.CENTRO, { tipo: 'gravador', dias: 30 });
        await expect(l.pedidos.criar(l.marina, l.CENTRO, d, HOJE)).resolves.toMatchObject({ id: a.id });
        expect(await l.pedido(a.id)).toMatchObject({ guarda_dias: 45 });
        expect((await lista()).guarda).toEqual([{ lojaId: l.CENTRO, dias: 30, registrado: true }]);
      });

      it('na loja que ainda não disse, vale o que a pessoa escreve, e o último pedido vira a sugestão', async () => {
        await l.pedidos.criar(l.nilo, l.NORTE, gravacao({ guardaDias: 12 }), HOJE);
        await l.pedidos.criar(l.marina, l.CENTRO, gravacao(), HOJE);
        expect((await lista()).guarda.sort((a, b) => a.dias - b.dias)).toEqual([{ lojaId: l.NORTE, dias: 12, registrado: false }, { lojaId: l.CENTRO, dias: 30, registrado: false }]);
      });

      it('a parte da gerência ganha os acertos da loja dela, ou a pergunta; com o ajuste desligado, nada', async () => {
        expect((await daGerencia()).cameras).toEqual([{ titulo: 'Dizer se a loja tem câmera', texto: 'Ninguém respondeu ainda. Se não tem, é só dizer.', botao: 'Dizer', acerto: null }]);
        await mudar(l.CENTRO, { cameras: [{ lugar: 'fundos', pegaPorta: false }] });
        await mudar(l.NORTE, { som: true });
        expect((await daGerencia()).cameras).toMatchObject([{ titulo: 'Pôr a placa na porta dos fundos', texto: 'É por onde a equipe entra', botao: 'Já pus', acerto: { tipo: 'placa', alvo: 'fundos' } }]);
        expect((await daGerencia(l.nilo, l.NORTE)).cameras.map((c) => c.titulo)).toEqual(['Desligar o som']);
        await acertar(l.CENTRO, { tipo: 'placa', alvo: 'fundos' }, undefined, l.marina);
        expect((await daGerencia()).cameras).toEqual([]);
        await insere(l.pool, 'dados_ajuste', { tenant_id: l.T, gerente_cameras: false });
        expect((await daGerencia(l.nilo, l.NORTE)).cameras).toEqual([]);
      });
    });

    it('com a separação por empresa ligada no banco, a loja lê e grava só o que é dela', async () => {
      await mudar(l.CENTRO);
      await comEmpresaNoBanco(l.T, async () => {
        expect((await l.comBarreira.cameras.ver(l.paulo, null, l.CENTRO, HOJE)).loja).toMatchObject({ versao: 1, situacao: 'certa' });
        await expect(l.comBarreira.cameras.mudar(l.paulo, null, { ...corpo({ som: true }), lojaId: l.CENTRO, versao: 1 } as MudarCamerasDto, HOJE)).resolves.toEqual({ versao: 2 });
        await expect(l.comBarreira.cameras.acertar(l.paulo, null, { lojaId: l.CENTRO, tipo: 'placa', alvo: 'caixa', feitoEm: '2027-05-19' }, { buffer: FOTO }, HOJE)).resolves.toEqual({ versao: 3, meses: 6 });
      });
      await comEmpresaNoBanco(l.OUTRA, async () => {
        expect((await l.comBarreira.cameras.ver(l.paulo, null, undefined, HOJE)).lojas).toEqual([]);
      });
    });
  });
}
