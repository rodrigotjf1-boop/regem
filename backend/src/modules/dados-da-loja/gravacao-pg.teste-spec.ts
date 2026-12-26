import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import type { AuthUser } from '../../auth/auth-user';
import { HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, celular, codigo, novo } from './a-loja-de-teste.teste-spec';
import * as f from './dados.frases';
import type { EntregarGravacaoDto } from './dto/dados-da-loja.dto';
import { conferirPeloCodigo } from './os-seis-pedidos.teste-spec';
import type { PedidoNovo } from './pedidos.service';
import { semEspacos, textoDoPdf } from './texto-do-pdf.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ENTREGAR A GRAVAÇÃO e A PROVA, com o banco: a quem a gravação pode ir, o papel que se guarda e o que a prova diz (e não diz).

/** Os primeiros bytes de cada tipo: é por eles que o arquivo se conhece. */
const FOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const DE_SABADO: Partial<PedidoNovo> = { nome: 'Fabiana Luz', quer: 'gravacao', porOnde: 'loja', dia: '2027-05-16', gravadoDia: '2027-05-15', gravadoDe: '20:00', gravadoAte: '21:00', gravadoOnde: 'salão', guardaDias: 30 };

export function provaDaGravacao(url: () => string): void {
  describe('entregar a gravação', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
      await l.ligarWhatsapp('cloud');
    });
    afterAll(() => l?.fechar());
    afterEach(() => l.limpar());

    /** Alguém quer a gravação de sábado, e a gerência já separou o trecho (salvo quando se diz que não). */
    const pedida = async (o: { separada?: boolean } = {}) => {
      const { id, numero, versao } = await l.pedidos.criar(l.marina, l.CENTRO, novo(DE_SABADO), HOJE);
      if (o.separada !== false) await l.pedidos.separei(l.marina, l.CENTRO, id, { versao, onde: 'pendrive', dia: '2027-05-18' }, HOJE);
      return { id, numero };
    };
    const corpo = async (id: string, mais: Partial<EntregarGravacaoDto> = {}): Promise<EntregarGravacaoDto> =>
      ({ versao: (await l.pedido(id)).versao, a: 'policia', papel: 'Ofício 1234/2027', recebeu: 'Investigador Nunes', dia: '2027-05-19', pin: PIN, ...mais }) as EntregarGravacaoDto;
    const entregar = (id: string, d: EntregarGravacaoDto, foto?: Buffer, u: AuthUser = l.paulo, unidade: string | null = null) =>
      l.gravacao.entregar(u, unidade, id, d, foto && { buffer: foto }, HOJE);
    const arquivos = (id: string): Promise<any[]> => l.q(`select * from dados_arquivo where pedido_id = $1`, [id]);
    const aGaveta = (id: string) => l.leitura.abrir(l.paulo, null, id, HOJE);

    it('fica guardado a quem foi, o número do papel, quem recebeu, o dia e a foto do pedido; a trilha leva só quantas letras', async () => {
      const p = await pedida();
      const d = await corpo(p.id, { papel: '  Ofício   1234/2027 ' });
      expect(await entregar(p.id, d, FOTO)).toEqual({ id: p.id, numero: p.numero, versao: d.versao + 1 });
      expect(await l.pedido(p.id)).toMatchObject({ desfecho: 'gravacao_policia', entrega_papel: 'Ofício 1234/2027', entrega_recebeu: 'Investigador Nunes', feito_por: l.paulo.colaboradorId, versao: d.versao + 1 });

      const [a] = await arquivos(p.id);
      expect(a).toMatchObject({ tipo: 'pedido_assinado', mime: 'image/png', bytes: FOTO.length, vence_em: null, endereco_hash: null, cliente_id: null, candidato_id: null, colaborador_id: null, saiu_em: null });
      expect(a.conteudo.includes('PNG')).toBe(false);
      expect(await l.papeis.pedidoAssinado(l.paulo, null, p.id)).toEqual({ nome: `pedido-assinado-${p.numero}.png`, mime: 'image/png', bytes: FOTO });
      await expect(l.papeis.pedidoAssinado(l.marina, l.CENTRO, p.id)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));

      const trilha = await l.trilha(p.id);
      expect(trilha[trilha.length - 1]).toMatchObject({ acao: 'dados.gravacao', tipo: 'lgpd', detalhe: { numero: p.numero, dia: '2027-05-19', letrasDoPapel: 16, letrasDeQuemRecebeu: 18, comFoto: true } });
      const escrito = JSON.stringify([trilha, await l.eventos(p.id)]);
      for (const x of ['1234', 'Nunes', 'Fabiana']) expect(escrito).not.toContain(x);

      const g = await aGaveta(p.id);
      expect(g).toMatchObject({ situacao: 'feito', acoes: ['prova'], gravacao: { quem: 'policia', papel: 'Ofício 1234/2027', recebeu: 'Investigador Nunes', temFoto: true } });
      expect(g.tem.itens[0]).toMatchObject({ titulo: 'Câmera: salão', destino: 'Entregue' });
      // O arquivo da polícia ou da Justiça não vence: é a prova da entrega.
      await l.volta.tirarAsVencidas(l.T);
      expect((await arquivos(p.id))[0].conteudo).toBeInstanceOf(Buffer);
      expect(l.mandadas).toEqual([]);
    });

    it('sem a foto e sem ter separado antes, também se anota; e a polícia e a Justiça são duas entregas diferentes', async () => {
      const p = await pedida({ separada: false });
      const d = await corpo(p.id, { a: 'justica' });
      await entregar(p.id, d);
      expect(await l.pedido(p.id)).toMatchObject({ desfecho: 'gravacao_justica', separado_dia: null });
      expect(await arquivos(p.id)).toEqual([]);
      expect((await aGaveta(p.id)).gravacao).toMatchObject({ quem: 'justica', temFoto: false });
      await expect(l.papeis.pedidoAssinado(l.paulo, null, p.id)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
    });

    it('o mesmo toque de novo não grava outra vez; com outro papel, outro nome ou outro dia, é outra entrega, e não cabe', async () => {
      const p = await pedida();
      const d = await corpo(p.id);
      const primeira = await entregar(p.id, d, FOTO);
      expect(await entregar(p.id, { ...d, pin: PIN_ERRADO }, FOTO)).toEqual(primeira);
      for (const outra of [{ papel: 'Ofício 9' }, { recebeu: 'Outra pessoa' }, { dia: '2027-05-18' }, { a: 'justica' as const }]) {
        await expect(entregar(p.id, { ...d, ...outra }, FOTO)).rejects.toMatchObject(codigo('MUDOU', { versao: primeira.versao }));
      }
      expect(await arquivos(p.id)).toHaveLength(1);

      const q = await pedida();
      const dois = await corpo(q.id);
      const r = await l.juntas(['select 1 from dados_pedido where id = $1 for update', [q.id]], () => entregar(q.id, dois, FOTO), () => entregar(q.id, dois, FOTO));
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await arquivos(q.id)).toHaveLength(1);
      expect((await l.eventos(q.id)).filter((e) => e.tipo === 'fechou')).toHaveLength(1);
    });

    it('quem não pode, o PIN errado, o dia impossível e o arquivo que não é foto: nada muda', async () => {
      const p = await pedida();
      const d = await corpo(p.id);
      const recusa = async (tentativa: Promise<unknown>, code: string) => {
        await expect(tentativa).rejects.toMatchObject(codigo(code));
        expect(await l.pedido(p.id)).toMatchObject({ versao: d.versao, desfecho: null, entrega_papel: null });
        expect(await arquivos(p.id)).toEqual([]);
      };
      await recusa(entregar(p.id, d, undefined, l.marina, l.CENTRO), 'SO_PRESIDENTE');
      await recusa(entregar(p.id, d, undefined, l.suporte), 'SO_PRESIDENTE');
      await recusa(entregar(p.id, d, undefined, l.vizinho), 'PEDIDO_NAO_ENCONTRADO');
      await recusa(entregar(p.id, { ...d, versao: d.versao - 1 }), 'MUDOU');
      // Antes do dia gravado, e amanhã.
      for (const dia of ['2027-05-14', '2027-05-20']) await recusa(entregar(p.id, { ...d, dia }), 'DIA_INVALIDO');
      await recusa(entregar(p.id, { ...d, papel: ' x ' }), 'CORPO_INVALIDO');
      await recusa(entregar(p.id, d, Buffer.from('um texto qualquer')), 'ARQUIVO_INVALIDO');
      await recusa(entregar(p.id, d, Buffer.alloc(0)), 'ARQUIVO_INVALIDO');
      await recusa(entregar(p.id, d, undefined, l.sonia), 'SEM_PIN');
      await recusa(entregar(p.id, { ...d, pin: PIN_ERRADO }), 'PIN_ERRADO');

      const daBruna = await l.pedidos.criar(l.paulo, l.CENTRO, novo(), HOJE);
      await expect(entregar(daBruna.id, await corpo(daBruna.id))).rejects.toMatchObject(codigo('NAO_CABE'));
    });

    it('com a separação por empresa ligada no banco', async () => {
      const p = await pedida();
      const d = await corpo(p.id);
      await comEmpresaNoBanco(l.T, async () => {
        await l.comBarreira.gravacao.entregar(l.paulo, null, p.id, d, { buffer: FOTO }, HOJE);
        expect((await l.comBarreira.papeis.pedidoAssinado(l.paulo, null, p.id)).bytes).toEqual(FOTO);
        expect((await l.comBarreira.papeis.prova(l.paulo, null, p.id, HOJE)).mime).toBe('application/pdf');
      });
    });
  });

  describe('a prova do que foi feito', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
      await l.ligarWhatsapp('cloud');
    });
    afterAll(() => l?.fechar());
    afterEach(() => l.limpar());
    const prova = async (id: string) => {
      const papel = await l.papeis.prova(l.paulo, null, id, HOJE);
      return { papel, texto: textoDoPdf(papel.bytes) };
    };

    it('a de quem pediu para apagar: o número, as datas com o ano, como se soube quem é, o que saiu e quem fez; nunca o nome nem o telefone', async () => {
      const telefone = celular();
      await l.cliente('Bruna Teles', telefone);
      const p = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ telefone, dia: '2027-05-12' }), HOJE);
      await expect(l.papeis.prova(l.paulo, null, p.id, HOJE)).rejects.toMatchObject(codigo('NAO_CABE'));
      await conferirPeloCodigo(l, p.id, HOJE);
      const g = await l.leitura.abrir(l.paulo, null, p.id, HOJE);
      await l.apagar.apagar(l.paulo, null, p.id, { visto: g.contagem as any, versao: g.versao, escrito: `apagar ${p.numero}`, pin: PIN }, HOJE);

      const { papel, texto } = await prova(p.id);
      expect(papel).toMatchObject({ nome: `prova-pedido-${p.numero}.pdf`, mime: 'application/pdf' });
      for (const x of [
        'Prova do pedido de dados', `Pedido nº ${p.numero}, Loja Centro`, 'Tirada em quarta, 19/05/2027.', 'quarta, 12/05/2027', 'quinta, 27/05/2027', 'Os dados saíram', f.TITULO_DA_LISTA.apagar, 'Cadastro', 'Saiu.',
        'Paulo: os dados saíram', `Pedido nº ${p.numero}. Esta prova não leva o nome nem o telefone de quem pediu.`,
      ]) expect(texto).toContain(semEspacos(x));
      expect(texto).not.toMatch(/Bruna|Teles|Você|undefined|null/);
      expect(texto).not.toContain(telefone.slice(-4));
      await expect(l.papeis.prova(l.marina, l.CENTRO, p.id, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      await expect(l.papeis.prova(l.vizinho, null, p.id, HOJE)).rejects.toMatchObject(codigo('PEDIDO_NAO_ENCONTRADO'));
    });

    it('a da cópia não leva o nome, mesmo que o pedido ainda o tenha; a da gravação diz a quem foi', async () => {
      const telefone = celular();
      await l.cliente('Renato Dias', telefone);
      const p = await l.pedidos.criar(l.paulo, l.CENTRO, novo({ nome: 'Renato Dias', telefone, quer: 'copia' }), HOJE);
      await conferirPeloCodigo(l, p.id, HOJE);
      const { versao } = await l.pedido(p.id);
      await l.copia.entregar(l.paulo, null, p.id, { como: 'link', escrito: `entregar ${p.numero}`, pin: PIN, versao }, HOJE);
      const daCopia = (await prova(p.id)).texto;
      for (const x of [f.comoAcabou('copia_link')!, f.TITULO_DA_LISTA.copia, 'Foi.']) expect(daCopia).toContain(semEspacos(x));
      expect(daCopia).not.toMatch(/Renato|Dias|undefined|null/);

      const g = await l.pedidos.criar(l.marina, l.CENTRO, novo(DE_SABADO), HOJE);
      await l.gravacao.entregar(l.paulo, null, g.id, { versao: g.versao, a: 'justica', papel: 'Mandado 77', recebeu: 'Oficial Reis', dia: '2027-05-19', pin: PIN }, undefined, HOJE);
      const daGravacao = (await prova(g.id)).texto;
      for (const x of ['Mandado 77', 'Oficial Reis', 'Sábado, 15/05/2027, das 20h às 21h', 'A gravação não vai para quem pediu. Vai para a polícia ou a Justiça.']) expect(daGravacao).toContain(semEspacos(x));
      expect(daGravacao).not.toMatch(/Fabiana|Luz|undefined|null|0000/);
    });
  });
}
