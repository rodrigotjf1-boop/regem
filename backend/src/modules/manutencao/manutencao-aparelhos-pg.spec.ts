// OS APARELHOS contra Postgres de verdade (fase M1 da manutenção preventiva; mig 627, que roda na nuvem e no servidor da loja): a ficha, o
// que parou e voltou, a mudança de loja e a foto da etiqueta. O cadastro é um só com a cozinha: o que ela mede e a planilha dela não mudam
// porque alguém mexeu aqui.
import { randomUUID } from 'node:crypto';
import { ManutencaoEtiquetaService, LEITURAS_DA_ETIQUETA_POR_DIA } from './manutencao-etiqueta.service';
import { abrirAManutencao, type ManutencaoDeTeste, recusa, regra } from './manutencao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('manutencao-aparelhos-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

descrever('os aparelhos da manutenção (Postgres)', () => {
  let m: ManutencaoDeTeste;

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como a nuvem
    m = await abrirAManutencao(URL_PG!);
  });
  afterAll(() => m?.fechar());
  beforeEach(() => {
    m.noServidorDa(null);
    m.agora('2027-01-19 10:40');
    m.trilha.length = 0;
    m.cozinhas.length = 0;
    m.cidades.regras = [];
    m.cidades.lugares.clear();
  });

  const naLista = (tela: any, nome: string): any => tela.aparelhos.find((a: any) => a.nome === nome);
  const daFicha = (gaveta: any, rotulo: string): any => gaveta.ficha.find((l: any) => l.rotulo === rotulo);

  describe('a ficha', () => {
    it('a garantia é calculada, o que falta é dito, e a lista vem com o que pede atenção primeiro', async () => {
      const { t, marina } = await m.rede();
      expect(await marina.aparelhos()).toMatchObject({ primeiraVez: true, aparelhos: [], podeMudar: true });
      await marina.cadastrar({ nome: 'Fogão', tipo: 'fogao', marcaModelo: 'Marca Um 6B', serie: 'AB-1234', compradoEm: '2024-11-10', garantiaMeses: 12 });
      await marina.cadastrar({ nome: 'Câmara fria', tipo: 'frio', marcaModelo: 'Marca Dois CF-20', compradoEm: '2026-02-12', garantiaMeses: 12 });
      await marina.cadastrar({ nome: 'Ar do salão', tipo: 'ar', marcaModelo: 'Marca Três 36', compradoEm: '2025-06-01', garantiaMeses: 24 });
      await marina.cadastrar({ nome: 'Moedor', tipo: 'moedor' });
      const tela = await marina.aparelhos();
      expect(tela.primeiraVez).toBe(false);
      expect(tela.aparelhos.map((a: any) => [a.nome, a.marca, a.garantia, a.nomeDaSituacao, a.detalhe])).toEqual([
        ['Câmara fria', 'Marca Dois CF-20', 'Até 12/02/2027', 'Garantia no fim', 'Faltam 24 dias'],
        ['Ar do salão', 'Marca Três 36', 'Até 01/06/2027', 'Faltam dados', 'Sem a potência em BTU/h'],
        ['Moedor', 'Sem marca', 'Sem data', 'Faltam dados', 'Sem a foto da etiqueta'],
        ['Fogão', 'Marca Um 6B', 'Acabou em 10/11/2025', 'Sem novidade', ''],
      ]);
      // Uma loja só: ninguém precisa ler o nome dela em cada linha.
      expect(tela.aparelhos.every((a: any) => a.loja === null)).toBe(true);
      const gaveta = await marina.aparelho(naLista(tela, 'Fogão').id);
      expect(gaveta.ficha).toEqual([
        { rotulo: 'Marca e modelo', valor: 'Marca Um 6B', falta: false, nota: null },
        { rotulo: 'Número de série', valor: 'AB-1234', falta: false, nota: null },
        { rotulo: 'Comprado em', valor: '10/11/2024', falta: false, nota: null },
        { rotulo: 'Garantia', valor: 'Acabou em 10/11/2025', falta: false, nota: '12 meses' },
      ]);
      expect(gaveta.edicao).toMatchObject({ nome: 'Fogão', tipo: 'fogao', garantiaMeses: 12, tipoFixo: null, entraNasMedidas: null });
      expect((await m.quantas(t)).aparelho).toBe(4);
    });

    it('cadastrar de novo com o mesmo id é a mesma ficha; com outros dados, é recusado; o nome não se repete na loja', async () => {
      const { t, centro, marina, paulo, ana } = await m.rede();
      const corpo = { id: randomUUID(), nome: 'Câmara fria', tipo: 'frio', marcaModelo: 'Marca Dois CF-20' };
      expect(await marina.cadastrar(corpo)).toEqual({ id: corpo.id, repetido: false, texto: 'Aparelho cadastrado.' });
      expect(await marina.cadastrar(corpo)).toMatchObject({ id: corpo.id, repetido: true });
      expect(await recusa(marina.cadastrar({ ...corpo, marcaModelo: 'Outra' }))).toMatchObject({ status: 409, code: 'APARELHO_JA_CADASTRADO' });
      // O mesmo id, em outra loja: a resposta é a mesma, e não diz de quem é.
      expect(await recusa(paulo.cadastrar(corpo))).toMatchObject({ status: 409, code: 'APARELHO_JA_CADASTRADO' });
      expect(await recusa(marina.cadastrar({ nome: '  CÂMARA   FRIA ', tipo: 'frio' }))).toMatchObject({ status: 409, code: 'NOME_REPETIDO' });
      await paulo.cadastrar({ nome: 'Câmara fria', tipo: 'frio' });
      expect((await m.quantas(t)).aparelho).toBe(2);
      // A presidente, olhando todas as lojas, diz em qual; olhando uma, é ela.
      expect(await recusa(ana.cadastrar({ nome: 'Coifa', tipo: 'coifa' }))).toMatchObject({ status: 400, code: 'ESCOLHA_A_LOJA' });
      const coifa = await m.novoAparelho(ana, { nome: 'Coifa', tipo: 'coifa', lojaId: centro });
      const chapa = await m.novoAparelho(ana, { nome: 'Chapa', tipo: 'fogao' }, centro);
      expect((await m.q(`select unidade_id from aparelho where id = any($1::uuid[])`, [[coifa, chapa]])).map((x) => x.unidade_id)).toEqual([centro, centro]);
      expect(m.trilha.filter((x) => x.acao === 'incluiu_aparelho').map((x) => [x.naTransacao, x.tipo, x.detalhe.nome, x.detalhe.comFoto])).toEqual([
        [true, 'modulos', 'Câmara fria', false],
        [true, 'modulos', 'Câmara fria', false],
        [true, 'modulos', 'Coifa', false],
        [true, 'modulos', 'Chapa', false],
      ]);
    });

    it('mudar leva só o que mudou, o nulo tira, e quem chegou depois fica sabendo', async () => {
      const { t, marina } = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Ar do salão', tipo: 'ar', marcaModelo: 'Marca Três', compradoEm: '2025-06-01', garantiaMeses: 24, btu: 36000 });
      const versao = await m.versaoDoAparelho(marina, id);
      expect(await marina.ficha(id, { versao, serie: 'SN 77-123', garantiaMeses: null })).toEqual({ id, repetido: false, texto: 'Guardado.' });
      expect(await m.q(`select nome, tipo, marca_modelo, serie, comprado_em::text as comprado_em, garantia_meses, btu from aparelho where id = $1`, [id])).toEqual([
        { nome: 'Ar do salão', tipo: 'ar', marca_modelo: 'Marca Três', serie: 'SN 77-123', comprado_em: '2025-06-01', garantia_meses: null, btu: 36000 },
      ]);
      expect(daFicha(await marina.aparelho(id), 'Garantia')).toEqual({ rotulo: 'Garantia', valor: 'Falta', falta: true, nota: 'Quantos meses? Está na nota ou no manual.' });
      expect(await recusa(marina.ficha(id, { versao, nome: 'Ar da frente' }))).toMatchObject({ status: 409, code: 'APARELHO_MUDOU' });
      const agora = await m.versaoDoAparelho(marina, id);
      expect(await marina.ficha(id, { versao: agora, nome: 'Ar do salão' })).toEqual({ id, repetido: true, texto: 'Nada mudou na ficha.' });
      expect(await m.versaoDoAparelho(marina, id)).toBe(agora);
      // A potência é do ar-condicionado: trocar o tipo a tira.
      await marina.ficha(id, { versao: agora, tipo: 'outro' });
      expect(await m.q(`select tipo, btu from aparelho where id = $1`, [id])).toEqual([{ tipo: 'outro', btu: null }]);
      expect(m.trilha.at(-1)).toMatchObject({ acao: 'mudou_aparelho', entidadeId: id, tenantId: t, detalhe: { nome: 'Ar do salão', tipo: { antes: 'ar', depois: 'outro' }, btu: { antes: 36000, depois: null } } });
    });

    it('o que não pode entrar volta com o motivo, e nada é gravado', async () => {
      const { t, marina } = await m.rede();
      const outra = await m.rede();
      const casos: [any, string][] = [
        [{ compradoEm: '2027-01-20' }, 'DIA_NO_FUTURO'],
        [{ compradoEm: '2026-02-30' }, 'DIA_INVALIDO'],
        [{ compradoEm: '0026-02-20' }, 'DIA_ANTIGO'],
        [{ btu: 12000 }, 'POTENCIA_SEM_LUGAR'],
        [{ etiquetaRef: 'https://exemplo.com/foto.jpg' }, 'FOTO_INVALIDA'],
        [{ etiquetaRef: m.enderecoDaFoto(outra.t) }, 'FOTO_INVALIDA'],
        [{ tipo: 'moto' }, 'CORPO_INVALIDO'],
        [{ garantiaMeses: 121 }, 'CORPO_INVALIDO'],
        [{ garantiaMeses: '12' }, 'CORPO_INVALIDO'],
        [{ btu: 999 }, 'CORPO_INVALIDO'],
        [{ nome: ' ' }, 'CORPO_INVALIDO'],
        [{ emUso: true }, 'CORPO_INVALIDO'],
        [{ parado: true }, 'CORPO_INVALIDO'],
      ];
      for (const [mais, code] of casos) expect({ mais, ...(await recusa(marina.cadastrar({ nome: 'Geladeira', tipo: 'frio', ...mais }))) }).toMatchObject({ mais, status: 400, code });
      expect((await m.quantas(t)).aparelho).toBe(0);
    });
  });

  describe('quem pode o quê', () => {
    it('quem é da equipe vê e anota que parou, e não muda a ficha; a outra loja e a outra empresa não veem nem mudam', async () => {
      const { t, centro, norte, ana, marina, rafael, paulo, pessoa } = await m.rede();
      const outra = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      const versao = await m.versaoDoAparelho(marina, id);
      const sofia = await pessoa('Sofia Dias', 'supervisao', centro);
      const semAcesso = { status: 403, code: 'SEM_ACESSO' };
      for (const p of [rafael, sofia]) {
        const gaveta = await p.aparelho(id);
        expect(gaveta).toMatchObject({ nome: 'Freezer', edicao: null, pode: { mudar: false, mudarDeLoja: false }, outrasLojas: [] });
        expect(await recusa(p.cadastrar({ nome: 'Outro', tipo: 'outro' }))).toMatchObject(semAcesso);
        expect(await recusa(p.ficha(id, { versao, nome: 'Outro' }))).toMatchObject(semAcesso);
        expect(await recusa(p.fotoDaEtiqueta({ buffer: Buffer.from('foto'), mimetype: 'image/jpeg' }))).toMatchObject(semAcesso);
      }
      const antes = await m.q(`select * from aparelho where id = $1`, [id]);
      const naoAchei = { status: 404, code: 'APARELHO_NAO_ENCONTRADO', message: 'Aparelho não encontrado.' };
      for (const [quem, p, olhando] of [
        ['o gerente da outra loja', paulo, undefined],
        ['a presidente olhando a outra loja', ana, norte],
        ['a gerente de outra empresa', outra.marina, undefined],
        ['a presidente de outra empresa', outra.ana, undefined],
      ] as const) {
        expect({ quem, ...(await recusa(p.aparelho(id, olhando))) }).toMatchObject({ quem, ...naoAchei });
        expect({ quem, ...(await recusa(p.ficha(id, { versao, nome: 'Meu' }, olhando))) }).toMatchObject({ quem, ...naoAchei });
        expect({ quem, ...(await recusa(p.parada(id, { versao, tipo: 'parou', dia: '2027-01-19' }, olhando))) }).toMatchObject({ quem, ...naoAchei });
        expect((await p.aparelhos(olhando)).aparelhos).toEqual([]);
      }
      expect(await recusa(marina.mudarDeLoja(id, { versao, lojaId: norte }))).toMatchObject(semAcesso);
      expect(await m.q(`select * from aparelho where id = $1`, [id])).toEqual(antes);
      expect(await m.quantas(t)).toMatchObject({ aparelho_parada: 0, aparelho: 1 });
      // A presidente vê as duas lojas de uma vez, cada aparelho com o nome da loja dele.
      await paulo.cadastrar({ nome: 'Chapa', tipo: 'fogao' });
      expect((await ana.aparelhos()).aparelhos.map((a: any) => [a.nome, a.loja])).toEqual([
        ['Chapa', 'Loja Norte'],
        ['Freezer', 'Loja Centro'],
      ]);
    });

    it('a porta lê campo a campo, também na consulta e no endereço', async () => {
      const { marina } = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      const versao = await m.versaoDoAparelho(marina, id);
      const recusados: [string, () => Promise<unknown>][] = [
        ['lista com consulta', () => marina.pedir('aparelhos', { query: { todas: '1' } })],
        ['gaveta com consulta', () => marina.pedir('aparelho', { params: { id }, query: { com: 'valor' } })],
        ['endereço torto', () => marina.aparelho('1')],
        ['ficha sem a versão', () => marina.ficha(id, { nome: 'Outro' })],
        ['ficha com versão torta', () => marina.ficha(id, { versao: 'nova', nome: 'Outro' })],
        ['ficha com a loja', () => marina.ficha(id, { versao, lojaId: randomUUID() })],
        ['nome nulo', () => marina.ficha(id, { versao, nome: null })],
        ['parada sem o dia', () => marina.parada(id, { versao, tipo: 'parou' })],
        ['parada de outro tipo', () => marina.parada(id, { versao, tipo: 'quebrou', dia: '2027-01-19' })],
        ['parada com campo a mais', () => marina.parada(id, { versao, tipo: 'parou', dia: '2027-01-19', quem: 'eu' })],
        ['foto com campo a mais', () => marina.pedir('lerAEtiqueta', { body: { lojaId: randomUUID() }, file: { buffer: Buffer.from('x') } })],
      ];
      for (const [caso, pedido] of recusados) {
        const { status, code } = await recusa(pedido());
        expect([caso, status, code]).toEqual([caso, 400, 'CORPO_INVALIDO']);
      }
    });
  });

  describe('parou e voltou a funcionar', () => {
    it('cada um numa linha, com o dia e quem anotou; o pedido de conserto nasce com o que já se sabe', async () => {
      const { t, marina, rafael } = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo', marcaModelo: 'Marca Quatro FH', serie: 'FH-9', compradoEm: '2026-03-02', garantiaMeses: 12 });
      const parou = { id: randomUUID(), versao: await m.versaoDoAparelho(rafael, id), tipo: 'parou', dia: '2027-01-17', nota: 'Não gela desde a queda de luz' };
      expect(await rafael.parada(id, parou)).toEqual({ id: parou.id, repetido: false, texto: 'Anotado: parou em 17/01.' });
      // A mesma anotação de novo, com a versão velha: vale uma só.
      expect(await rafael.parada(id, parou)).toMatchObject({ repetido: true });
      expect(await recusa(rafael.parada(id, { ...parou, dia: '2027-01-18' }))).toMatchObject({ status: 409, code: 'ANOTACAO_JA_GRAVADA' });

      const tela = await marina.aparelhos();
      expect(naLista(tela, 'Freezer')).toMatchObject({ situacao: 'parado', detalhe: 'Desde domingo, 17/01' });
      expect(tela.parados).toEqual([{ id, titulo: 'Freezer está sem funcionar', texto: 'Desde domingo, 17/01.' }]);
      const gaveta = await marina.aparelho(id);
      expect(gaveta).toMatchObject({ parado: true, topo: { titulo: 'Parado desde domingo, 17/01' } });
      expect(gaveta.paradas).toEqual([{ id: parou.id, titulo: 'Parou', quando: 'Domingo, 17/01', texto: 'Anotado por Rafael S., às 10:40. Não gela desde a queda de luz.' }]);
      expect(gaveta.conserto).toEqual({
        aberto: null,
        pedido: {
          titulo: 'Freezer: parou de funcionar',
          descricao:
            'Sem funcionar desde domingo, 17/01.\nMarca e modelo: Marca Quatro FH, número de série FH-9.\nNa garantia até 02/03/2027: peça a visita da assistência antes de pagar o conserto.',
          equipamentoRef: 'Freezer',
          aparelhoId: id,
          prioridade: 'alta',
        },
      });

      const versao = await m.versaoDoAparelho(marina, id);
      expect(await recusa(marina.parada(id, { versao, tipo: 'parou', dia: '2027-01-18' }))).toMatchObject({ status: 409, code: 'JA_ESTA_PARADO', message: 'Já está anotado como parado desde domingo, 17/01.' });
      expect(await recusa(marina.parada(id, { versao, tipo: 'voltou', dia: '2027-01-16' }))).toMatchObject({ status: 400, code: 'DIA_ANTES_DA_ANTERIOR' });
      expect(await recusa(marina.parada(id, { versao, tipo: 'voltou', dia: '2027-01-20' }))).toMatchObject({ status: 400, code: 'DIA_NO_FUTURO' });
      m.agora('2027-01-21 09:00');
      expect(await marina.parada(id, { versao, tipo: 'voltou', dia: '2027-01-20' })).toMatchObject({ texto: 'Anotado: voltou a funcionar em 20/01.' });
      const depois = await marina.aparelho(id);
      expect(depois.parado).toBe(false);
      expect(depois.paradas.map((p: any) => [p.titulo, p.quando])).toEqual([
        ['Voltou a funcionar', 'Quarta, 20/01'],
        ['Parou', 'Domingo, 17/01'],
      ]);
      expect(await recusa(marina.parada(id, { versao: depois.versao, tipo: 'voltou', dia: '2027-01-21' }))).toMatchObject({ status: 409, code: 'NAO_ESTA_PARADO' });
      expect(await recusa(marina.parada(id, { versao: depois.versao, tipo: 'parou', dia: '2027-01-19' }))).toMatchObject({ status: 400, code: 'DIA_ANTES_DA_ANTERIOR' });
      expect((await m.quantas(t)).aparelho_parada).toBe(2);
      expect(m.trilha.filter((x) => x.entidadeId === id).map((x) => x.acao)).toEqual(['incluiu_aparelho', 'aparelho_parou', 'aparelho_voltou']);
    });

    it('duas pessoas anotam ao mesmo tempo: uma linha, e a outra fica sabendo', async () => {
      const { t, marina, rafael } = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      const versao = await m.versaoDoAparelho(marina, id);
      const deu = await Promise.allSettled([marina, rafael].map((p) => p.parada(id, { versao, tipo: 'parou', dia: '2027-01-19' })));
      expect(deu.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected']);
      const { reason } = deu.find((d) => d.status === 'rejected') as PromiseRejectedResult;
      expect(reason.getResponse()).toMatchObject({ code: 'APARELHO_MUDOU' });
      expect((await m.quantas(t)).aparelho_parada).toBe(1);
    });

    it('a anotação do outro servidor, com o relógio adiantado, não fica na frente da que veio depois', async () => {
      const { t, centro, marina } = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      await m.q(`insert into aparelho_parada (id, tenant_id, unidade_id, aparelho_id, tipo, dia, em) values ($1, $2, $3, $4, 'parou', '2027-01-19', '2027-01-19T13:55:00Z')`, [randomUUID(), t, centro, id]);
      await marina.parada(id, { versao: await m.versaoDoAparelho(marina, id), tipo: 'voltou', dia: '2027-01-19' });
      expect((await marina.aparelho(id)).parado).toBe(false);
    });
  });

  describe('a cozinha não muda por causa da manutenção', () => {
    /** O que a cozinha mostra a quem mede: os equipamentos, as situações e a planilha do mês. */
    const vistaDaCozinha = async (p: any) => ({ aba: await p.naCozinha.aba(), planilha: await p.naCozinha.planilha({}) });

    it('o aparelho que não é dela, a marca, a garantia e o "parou" não mexem em nada do que ela mostra', async () => {
      const { marina, rafael } = await m.rede();
      const geladeira = await m.equipar(marina.naCozinha, 'Geladeira dos molhos', 'frio');
      await m.ligar(marina.naCozinha);
      await rafael.naCozinha.anotar({ equipamentoId: geladeira, valor: '3,8' });
      const antes = await vistaDaCozinha(rafael);
      await marina.cadastrar({ nome: 'Ar do salão', tipo: 'ar', btu: 24000 });
      await marina.cadastrar({ nome: 'Coifa', tipo: 'coifa' });
      await marina.ficha(geladeira, { versao: await m.versaoDoAparelho(marina, geladeira), marcaModelo: 'Marca Um', compradoEm: '2026-01-10', garantiaMeses: 12 });
      await rafael.parada(geladeira, { versao: await m.versaoDoAparelho(rafael, geladeira), tipo: 'parou', dia: '2027-01-19' });
      expect(await vistaDaCozinha(rafael)).toEqual(antes);
      // E o que a manutenção mostra da geladeira é a mesma linha.
      expect(naLista(await marina.aparelhos(), 'Geladeira dos molhos')).toMatchObject({ id: geladeira, marca: 'Marca Um', situacao: 'parado' });
      // O tipo já medido não muda: a planilha do mês diz de que se mediu.
      const gaveta = await marina.aparelho(geladeira);
      expect(gaveta.edicao.tipoFixo).toContain('já tem medidas anotadas na cozinha');
      expect(await recusa(marina.ficha(geladeira, { versao: gaveta.versao, tipo: 'outro' }))).toMatchObject({ status: 409, code: 'TIPO_EM_USO' });
    });

    it('cadastrar, tirar de uso, voltar e trocar o tipo acertam as horas de medir na mesma gravação', async () => {
      const { centro, marina } = await m.rede();
      await m.equipar(marina.naCozinha, 'Geladeira dos molhos', 'frio');
      await m.ligar(marina.naCozinha);
      const horasDe = async (id: string) => (await m.q(`select horas from cozinha_rotina where aparelho_id = $1 order by desde desc limit 1`, [id]))[0]?.horas ?? null;
      const mede = async (nome: string) => (await marina.naCozinha.aba()).equipamentos.some((e: any) => e.nome === nome);
      m.cozinhas.length = 0;

      expect((await marina.aparelhos()).entraNasMedidas).toMatchObject([{ lojaId: centro, texto: expect.stringContaining('entra nas medidas') }]);
      m.agora('2027-01-19 10:41');
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo' });
      expect(m.cozinhas).toEqual([centro]);
      expect((await horasDe(id)).length).toBeGreaterThan(0);
      expect(await mede('Freezer')).toBe(true);

      m.agora('2027-01-19 10:42');
      expect(await marina.ficha(id, { versao: await m.versaoDoAparelho(marina, id), emUso: false })).toMatchObject({ texto: 'Fora de uso. As manutenções dele saíram da agenda.' });
      expect(await horasDe(id)).toEqual([]);
      expect(await mede('Freezer')).toBe(false);
      const tela = await marina.aparelhos();
      expect(tela.aparelhos.map((a: any) => a.nome)).toEqual(['Geladeira dos molhos']);
      expect(tela.foraDeUso).toMatchObject([{ id, nome: 'Freezer' }]);
      expect(await marina.aparelho(id)).toMatchObject({ emUso: false, topo: { titulo: 'Fora de uso' }, oQueVem: [] });

      m.agora('2027-01-19 10:43');
      await marina.ficha(id, { versao: await m.versaoDoAparelho(marina, id), emUso: true });
      expect((await horasDe(id)).length).toBeGreaterThan(0);

      // Deixou de ser da cozinha: a rotina dele se encerra, e as horas não ficam em branco na planilha.
      m.agora('2027-01-19 10:44');
      await marina.ficha(id, { versao: await m.versaoDoAparelho(marina, id), tipo: 'outro' });
      expect(await horasDe(id)).toEqual([]);
      expect(await mede('Freezer')).toBe(false);
      expect(naLista(await marina.aparelhos(), 'Freezer')).toBeDefined();
      // E voltou a ser.
      m.agora('2027-01-19 10:45');
      await marina.ficha(id, { versao: await m.versaoDoAparelho(marina, id), tipo: 'frio' });
      expect((await horasDe(id)).length).toBeGreaterThan(0);
      expect(m.cozinhas).toHaveLength(5);
    });
  });

  describe('mudar de loja', () => {
    it('a linha da outra loja é nova, com a ficha e as manutenções; a daqui sai de uso com o que foi anotado', async () => {
      const { t, centro, norte, ana, marina, paulo } = await m.rede();
      const id = await m.novoAparelho(marina, { nome: 'Freezer', tipo: 'gelo', marcaModelo: 'Marca Quatro FH', compradoEm: '2026-03-02', garantiaMeses: 12 });
      const degelo = await m.novoServico(marina, { chave: 'degelo', aparelhoId: id, origem: 'manual', prazoN: 1, prazoUnidade: 'mes', ultimaEm: '2026-12-10' });
      await m.anotar(marina, 'feito', degelo, { dia: '2027-01-05' });
      await marina.parada(id, { versao: await m.versaoDoAparelho(marina, id), tipo: 'parou', dia: '2027-01-18' });
      await paulo.cadastrar({ nome: 'Freezer', tipo: 'gelo' });

      const gaveta = await ana.aparelho(id);
      expect(gaveta).toMatchObject({ pode: { mudarDeLoja: true }, outrasLojas: [{ id: norte, nome: 'Loja Norte' }] });
      const corpo = { id: randomUUID(), versao: gaveta.versao, lojaId: norte };
      expect(await recusa(ana.mudarDeLoja(id, corpo))).toMatchObject({ status: 409, code: 'NOME_REPETIDO' });
      expect(await recusa(ana.mudarDeLoja(id, { ...corpo, lojaId: centro }))).toMatchObject({ status: 400, code: 'MESMA_LOJA' });
      expect(await recusa(ana.mudarDeLoja(id, { ...corpo, lojaId: randomUUID() }))).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      m.noServidorDa(centro);
      expect(await recusa(ana.mudarDeLoja(id, corpo))).toMatchObject({ status: 409, code: 'SO_NA_NUVEM' });
      expect((await ana.aparelho(id)).pode.mudarDeLoja).toBe(false);
      m.noServidorDa(null);

      const comNome = { ...corpo, nome: 'Freezer do Centro' };
      expect(await ana.mudarDeLoja(id, comNome)).toEqual({ id: corpo.id, repetido: false, texto: 'Agora é da Loja Norte. O que foi anotado antes continua na loja de onde ele saiu.' });
      expect(await ana.mudarDeLoja(id, comNome)).toMatchObject({ id: corpo.id, repetido: true });

      const la = await paulo.aparelho(corpo.id);
      expect(la).toMatchObject({ nome: 'Freezer do Centro', parado: true, situacao: 'parado' });
      expect(daFicha(la, 'Marca e modelo').valor).toBe('Marca Quatro FH');
      expect(la.paradas).toMatchObject([{ titulo: 'Parou', quando: 'Segunda, 18/01', texto: expect.stringContaining('Já veio parado da outra loja.') }]);
      // A última vez foi junto: a data da agenda é a mesma dos dois lados.
      expect((await paulo.agenda()).servicos).toMatchObject([{ nome: 'Freezer do Centro', que: 'Tirar o gelo e limpar', proxima: 'Sexta, 05/02', ultima: 'Última: 05/01/2027' }]);
      expect((await marina.agenda()).servicos).toEqual([]);
      // Aqui, fora de uso, com o histórico inteiro.
      const daqui = await marina.aparelho(id);
      expect(daqui).toMatchObject({ emUso: false, paradas: [{ titulo: 'Parou' }] });
      expect((await marina.servico(degelo)).antes).toHaveLength(1);
      expect(await m.quantas(t)).toMatchObject({ manutencao_servico: 2, manutencao_registro: 1, aparelho_parada: 2 });
      expect(m.trilha.filter((x) => /loja/.test(x.acao)).map((x) => [x.acao, x.unidadeId, x.entidadeId])).toEqual([
        ['mudou_aparelho_de_loja', centro, id],
        ['recebeu_aparelho_de_outra_loja', norte, corpo.id],
      ]);
    });

    it('o prazo que era regra da cidade daqui não vai como regra de lá', async () => {
      const { centro, norte, ana, marina, paulo } = await m.rede();
      const rio = { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' };
      m.cidades.regras = [regra({ tipo: 'pmoc', abrangencia: 'estado', uf: 'RJ', norma: 'Lei estadual 1/2003, art. 1º' })];
      m.cidades.lugares.set(centro, rio).set(norte, { uf: 'SP', codigoMunicipio: 3550308, municipio: 'São Paulo' });
      const ar = await m.novoAparelho(marina, { nome: 'Ar do salão', tipo: 'ar', btu: 36000 });
      await m.novoServico(marina, { chave: 'ar_limpeza', aparelhoId: ar, empresa: true, origem: 'cidade', prazoN: 12, prazoUnidade: 'mes', ultimaEm: '2026-08-01' });
      expect((await marina.agenda()).servicos).toMatchObject([{ origem: 'Regra do estado do Rio de Janeiro', proxima: 'Domingo, 01/08' }]);
      await ana.mudarDeLoja(ar, { versao: await m.versaoDoAparelho(ana, ar), lojaId: norte });
      expect((await paulo.agenda()).servicos).toMatchObject([{ cada: 'Sem prazo', origem: 'Falta dizer o prazo', proxima: null, situacao: 'sem', ultima: 'Última: 01/08/2026' }]);
    });
  });

  describe('a soma do ar-condicionado', () => {
    it('é por loja, soma só o que tem a potência e diz de quem falta', async () => {
      const { centro, marina, paulo, ana } = await m.rede();
      await marina.cadastrar({ nome: 'Ar do salão', tipo: 'ar', btu: 36000 });
      await marina.cadastrar({ nome: 'Ar da cozinha', tipo: 'ar', btu: 24000 });
      expect((await marina.aparelhos()).soma).toMatchObject([{ lojaId: centro, titulo: 'Loja Centro: 60.000 BTU/h', texto: 'Não passa de 60.000', tom: 'ok' }]);
      const escritorio = await m.novoAparelho(marina, { nome: 'Ar do escritório', tipo: 'ar' });
      expect((await marina.aparelhos()).soma).toMatchObject([{ titulo: 'Loja Centro: 60.000 BTU/h', texto: 'Falta a potência de um', tom: 'info' }]);
      await marina.ficha(escritorio, { versao: await m.versaoDoAparelho(marina, escritorio), btu: 12000 });
      await paulo.cadastrar({ nome: 'Ar do salão', tipo: 'ar', btu: 18000 });
      const { soma, regraDaSoma } = await ana.aparelhos();
      expect(soma.map((s: any) => [s.titulo, s.texto, s.aparelhos.map((a: any) => a.potencia)])).toEqual([
        ['Loja Centro: 72.000 BTU/h', 'Passa de 60.000', ['24.000 BTU/h', '12.000 BTU/h', '36.000 BTU/h']],
        ['Loja Norte: 18.000 BTU/h', 'Abaixo de 60.000', ['18.000 BTU/h']],
      ]);
      expect(regraDaSoma).toContain('confirme com o técnico');
    });
  });

  describe('a foto da etiqueta', () => {
    const FOTO = { buffer: Buffer.from('uma foto de etiqueta'), mimetype: 'image/jpeg', originalname: 'etiqueta.jpg', size: 20 };
    const LIDA = { resultados: [{ titulo: 'Etiqueta de um ar-condicionado', transcricao: 'MARCA TRÊS\nMODELO: AR-36X\nNº DE SÉRIE: 77-123\nCAPACIDADE: 36.000 BTU/h' }] };
    const etiquetaDe = (o: { ligacao?: unknown; responde?: (interpretar: (d: unknown) => any, opcoes: any) => any; parado?: boolean } = {}) => {
      const chamadas: any[] = [];
      const graph: any = {
        ligacaoParaFoto: async () => ('ligacao' in o ? o.ligacao : { id: 'ligação de teste' }),
        analisar: async (...a: any[]) => {
          chamadas.push(a);
          return (o.responde ?? ((interpretar) => interpretar(LIDA)))(a[4], a[5]);
        },
      };
      const agentes: any = { parado: async () => o.parado === true, emNome: async (_agente: string, _onde: unknown, f: () => unknown) => f() };
      return { servico: new ManutencaoEtiquetaService(m.db, m.midia, graph, agentes), chamadas };
    };

    it('a leitura propõe, a foto fica guardada, e só entra na ficha o que a pessoa confirmar', async () => {
      const { t, marina } = await m.rede();
      const { servico, chamadas } = etiquetaDe();
      const p = m.portasDe(marina.u, servico);
      const lida = await p.fotoDaEtiqueta(FOTO);
      expect(lida).toMatchObject({ marcaModelo: expect.stringContaining('AR-36X'), serie: '77-123', btu: 36000, motivo: 'lida' });
      expect(lida.etiquetaRef).toContain(t);
      expect(chamadas).toHaveLength(1);
      expect((await m.quantas(t)).aparelho).toBe(0);
      const id = await m.novoAparelho(p, { nome: 'Ar do salão', tipo: 'ar', marcaModelo: lida.marcaModelo, serie: lida.serie, btu: lida.btu, etiquetaRef: lida.etiquetaRef });
      expect((await marina.aparelho(id)).etiqueta).toBe(lida.etiquetaRef);
      expect(m.trilha.at(-1).detalhe).toMatchObject({ comFoto: true });
      expect(JSON.stringify(m.trilha.at(-1))).not.toContain('http');
    });

    it('sem ligação, com o leitor parado, na demora ou sem nada legível, a foto fica e a pessoa escreve', async () => {
      const { marina } = await m.rede();
      const casos: [string, Parameters<typeof etiquetaDe>[0], string, number][] = [
        ['sem a ligação', { ligacao: null }, 'sem_leitura', 0],
        ['leitor de fotos parado', { parado: true }, 'sem_leitura', 0],
        ['demorou', { responde: (_i, o) => (o.aoFalhar('demora'), null) }, 'demorou', 1],
        ['franquia acabou', { responde: (_i, o) => (o.aoFalhar('franquia-esgotada'), null) }, 'sem_leitura', 1],
      ];
      for (const [caso, o, motivo, vezes] of casos) {
        const { servico, chamadas } = etiquetaDe(o);
        const deu = await m.portasDe(marina.u, servico).fotoDaEtiqueta(FOTO);
        expect([caso, deu.motivo, deu.marcaModelo, deu.serie, deu.btu, chamadas.length]).toEqual([caso, motivo, null, null, null, vezes]);
        expect(deu.etiquetaRef).toContain(marina.u.tenantId);
        expect(deu.texto).toBeTruthy();
      }
    });

    it('no teto do dia, a foto nem sai: fica guardada, sem gastar; o de amanhã é outro', async () => {
      const { centro, marina } = await m.rede();
      const { servico, chamadas } = etiquetaDe();
      for (let i = 0; i < LEITURAS_DA_ETIQUETA_POR_DIA; i++) await servico.paraALoja({ tenantId: marina.u.tenantId, unidadeId: centro }, FOTO as any);
      expect(chamadas).toHaveLength(LEITURAS_DA_ETIQUETA_POR_DIA);
      expect(await m.portasDe(marina.u, servico).fotoDaEtiqueta(FOTO)).toMatchObject({ motivo: 'sem_leitura' });
      expect(chamadas).toHaveLength(LEITURAS_DA_ETIQUETA_POR_DIA);
    });
  });
});
