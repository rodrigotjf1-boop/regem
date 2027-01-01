import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { MidiaController } from '../midia/midia.controller';
import { MidiaReconcileProcessor } from '../midia/midia-reconcile.processor';
import { MidiaService } from '../midia/midia.service';
import { SyncService } from '../sync/sync.service';
import { ConcluirTarefaDto } from '../tarefa/dto/concluir-tarefa.dto';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { BancoDaFoto, HOJE, impressao, recusaDe, URL_PG, type QuemMexe } from './banco-da-foto.teste-spec';
import { DE_QUAL_TAREFA, impressaoDoArquivo } from './marcas-da-tarefa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MESMA FOTO EM DOIS DIAS (OL-11, mig 654): vista antes de a tarefa fechar, na nuvem e no servidor da loja, sem IA e sem rede. E a promessa que
// vem antes: sem foto certa, a tarefa fecha como sempre fechou, com a mesma resposta.
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('foto-repetida-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const SEXTA = '2027-07-09';

descrever('a foto repetida na tarefa (Postgres)', () => {
  const banco = new BancoDaFoto();
  const { T } = banco;
  const antes = process.env.EDGE_MODE;
  let quem: QuemMexe;
  let tarefas: TarefaInstanciaService;
  let vitrine: string;

  const fechar = (id: string, foto: string, marca: object = {}, mesmaFoto?: boolean) =>
    tarefas.concluir(T, id, { estado: 'feita', fotos: [foto], marcas: [{ foto, ...marca }], ...(mesmaFoto === undefined ? {} : { mesmaFoto }) } as any, quem.cozinheira.colaboradorId);
  const naTarefa = async (id: string) => (await banco.q(`select estado, fotos, fotos_marcas as marcas from tarefa_instancia where id = $1`, [id]))[0];

  beforeAll(async () => {
    await banco.montar();
    tarefas = new TarefaInstanciaService(banco.db);
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
    await banco.desmontar();
  });
  beforeEach(async () => {
    delete process.env.EDGE_MODE;
    await banco.limpar();
    quem = await banco.quemMexe();
    vitrine = await banco.tarefa(banco.centro, 'Foto da vitrine de doces');
  });

  // O mesmo código nas duas pontas: o que muda é o banco de onde a foto certa veio.
  it.each([['na nuvem', undefined], ['no servidor da loja', 'true']])('%s: a mesma foto de sexta não fecha a de hoje, e diz o dia da outra', async (_, modo) => {
    if (modo) process.env.EDGE_MODE = modo;
    await banco.certa(vitrine, banco.centro);
    const sexta = await banco.noDia(vitrine, banco.centro, SEXTA);
    const hoje = await banco.noDia(vitrine, banco.centro, HOJE);
    await fechar(sexta, banco.fotoRef(), { arquivo: impressao('doces') });

    const outraVez = banco.fotoRef();
    const r = await recusaDe(fechar(hoje, outraVez, { arquivo: impressao('doces') }), 'FOTO_REPETIDA');
    expect(r).toMatchObject({ message: 'Esta foto é a mesma de sexta, 09/07. Tire outra agora, ou diga que é esta mesmo.', details: { dia: SEXTA, fotos: [outraVez] } });
    expect(await naTarefa(hoje)).toEqual({ estado: 'pendente', fotos: [], marcas: [] });

    // Outra foto fecha, e a impressão dela fica guardada para amanhã.
    const nova = banco.fotoRef();
    await fechar(hoje, nova, { arquivo: impressao('doces de agora') });
    expect(await naTarefa(hoje)).toEqual({ estado: 'feita', fotos: [nova], marcas: [{ foto: nova, arquivo: impressao('doces de agora'), imagem: null }] });
  });

  it('"é esta mesmo", e a fila sem internet mandando de novo: fecha, e a repetida fica marcada', async () => {
    await banco.certa(vitrine, banco.centro);
    await banco.noDia(vitrine, banco.centro, SEXTA, { fotos: ['x'], marcas: [{ foto: 'x', arquivo: impressao('doces'), imagem: null }] });
    const hoje = await banco.noDia(vitrine, banco.centro, HOJE);
    const foto = banco.fotoRef();
    await fechar(hoje, foto, { arquivo: impressao('doces') }, true);
    expect((await naTarefa(hoje)).marcas).toEqual([{ foto, arquivo: impressao('doces'), imagem: null, repetida: SEXTA }]);
    // De novo, como a fila faz quando a resposta se perdeu: o mesmo fim.
    await fechar(hoje, foto, { arquivo: impressao('doces') }, true);
    expect((await naTarefa(hoje)).estado).toBe('feita');
    // A foto nova que vai com a marca não vira repetida.
    const amanha = await banco.noDia(vitrine, banco.centro, '2027-07-13');
    const nova = banco.fotoRef();
    await fechar(amanha, nova, { arquivo: impressao('outra') }, true);
    expect((await naTarefa(amanha)).marcas).toEqual([{ foto: nova, arquivo: impressao('outra'), imagem: null }]);
  });

  it('a foto que o celular gravou de novo, com outro tamanho, também aparece pela imagem', async () => {
    await banco.certa(vitrine, banco.centro);
    const imagem = 'c3a5'.repeat(16);
    await banco.noDia(vitrine, banco.centro, SEXTA, { fotos: ['x'], marcas: [{ foto: 'x', arquivo: impressao('um'), imagem }] });
    const hoje = await banco.noDia(vitrine, banco.centro, HOJE);
    await recusaDe(fechar(hoje, banco.fotoRef(), { arquivo: impressao('dois'), imagem: `c3a4${'c3a5'.repeat(15)}` }), 'FOTO_REPETIDA');
    await fechar(hoje, banco.fotoRef(), { arquivo: impressao('dois'), imagem: '3c5a'.repeat(16) });
    expect((await naTarefa(hoje)).estado).toBe('feita');
  });

  it('só conta a mesma tarefa, na mesma loja, nos últimos 30 dias: a outra loja, a outra tarefa, a de 31 dias e ela mesma não contam', async () => {
    const marca = { arquivo: impressao('doces') };
    const comEla = (foto: string) => ({ fotos: [foto], marcas: [{ foto, ...marca, imagem: null }] });
    await banco.certa(vitrine, banco.centro);
    const [noNorte, saladas] = [await banco.tarefa(banco.norte, 'Foto da vitrine de doces'), await banco.tarefa(banco.centro, 'Foto das saladas')];
    await banco.certa(noNorte, banco.norte);
    await banco.noDia(noNorte, banco.norte, SEXTA, comEla('a'));
    await banco.noDia(saladas, banco.centro, SEXTA, comEla('b'));
    await banco.noDia(vitrine, banco.centro, '2027-06-11', comEla('c'));
    const hoje = await banco.noDia(vitrine, banco.centro, HOJE);
    const foto = banco.fotoRef();
    await fechar(hoje, foto, marca);
    await fechar(hoje, foto, marca); // reaberta e fechada com a mesma foto
    expect((await naTarefa(hoje)).marcas).toEqual([{ foto, ...marca, imagem: null }]);
    // Com 30 dias, conta.
    await banco.noDia(vitrine, banco.centro, '2027-06-12', comEla('d'));
    expect((await recusaDe(fechar(hoje, foto, marca), 'FOTO_REPETIDA')).details.dia).toBe('2027-06-12');
  });

  it('a tarefa de todo dia nasce de novo a cada dia: é a mesma pelo título, sem ligar para maiúscula nem espaço a mais', async () => {
    const doDia = (titulo: string) => banco.tarefa(banco.centro, titulo, { origem: 'avulsa', recorrencia_tipo: 'avulsa' });
    await banco.certa(vitrine, banco.centro);
    await banco.noDia(await doDia('  foto da  VITRINE de doces'), banco.centro, SEXTA, { fotos: ['x'], marcas: [{ foto: 'x', arquivo: impressao('doces'), imagem: null }] });
    const hoje = await banco.noDia(await doDia('Foto da vitrine de doces '), banco.centro, HOJE);
    expect((await recusaDe(fechar(hoje, banco.fotoRef(), { arquivo: impressao('doces') }), 'FOTO_REPETIDA')).details.dia).toBe(SEXTA);
    // O título parecido é outra tarefa.
    const outra = await banco.noDia(await doDia('Foto da vitrine de doces do salão'), banco.centro, HOJE);
    await fechar(outra, banco.fotoRef(), { arquivo: impressao('doces') });
    expect((await naTarefa(outra)).marcas).toEqual([]);
  });

  it('a que foi pedida no lugar de outra se compara com as da tarefa de onde ela veio', async () => {
    await banco.certa(vitrine, banco.centro);
    await banco.noDia(vitrine, banco.centro, SEXTA, { fotos: ['x'], marcas: [{ foto: 'x', arquivo: impressao('doces'), imagem: null }] });
    const pedida = await banco.tarefa(banco.centro, 'Tirar outra foto: Vitrine de doces', { origem: 'avulsa', recorrencia_tipo: 'avulsa', recorrencia_config: JSON.stringify({ [DE_QUAL_TAREFA]: vitrine }) });
    const hoje = await banco.noDia(pedida, banco.centro, HOJE);
    expect((await recusaDe(fechar(hoje, banco.fotoRef(), { arquivo: impressao('doces') }), 'FOTO_REPETIDA')).details.dia).toBe(SEXTA);
  });

  it('sem foto certa valendo, com o ajuste desligado ou sem a impressão, a tarefa fecha como sempre, com a mesma resposta', async () => {
    const marca = { arquivo: impressao('doces') };
    await banco.noDia(vitrine, banco.centro, SEXTA, { fotos: ['x'], marcas: [{ foto: 'x', ...marca, imagem: null }] });
    const hoje = await banco.noDia(vitrine, banco.centro, HOJE);
    const semNada: any = await fechar(hoje, banco.fotoRef(), marca);
    expect((await naTarefa(hoje)).marcas).toEqual([]);
    for (const o of [{ recusa_repetida: false }, { versao: 2, saiu_em: '2027-07-01T12:00:00Z' }]) await banco.certa(vitrine, banco.centro, o);
    await fechar(hoje, banco.fotoRef(), marca);
    expect((await naTarefa(hoje)).marcas).toEqual([]);

    await banco.certa(vitrine, banco.centro, { versao: 3 });
    const foto = banco.fotoRef();
    const antiga: any = await tarefas.concluir(T, hoje, { estado: 'feita', fotos: [foto] } as any, quem.cozinheira.colaboradorId);
    // A tela de antes, que não manda a impressão, nunca fica presa.
    expect([antiga.estado, (await naTarefa(hoje)).marcas]).toEqual(['feita', []]);
    // Com a peça valendo, a resposta também não ganha campo nenhum.
    const comAPeca: any = await fechar(hoje, foto, { arquivo: impressao('nova') });
    expect(Object.keys(comAPeca)).toEqual(Object.keys(semNada));
    expect(Object.keys(comAPeca)).not.toContain('fotosMarcas');
    // "Não concluída" não tem foto.
    await tarefas.concluir(T, hoje, { estado: 'nao_feita', motivo: 'faltou', fotos: [foto], marcas: [{ foto, ...marca }] } as any, quem.cozinheira.colaboradorId);
    expect((await naTarefa(hoje)).estado).toBe('nao_feita');
  });

  it('o corpo: a impressão torta é recusada, a certa passa, e o que não é dela some', async () => {
    const erros = async (corpo: object) => (await validate(plainToInstance(ConcluirTarefaDto, corpo), { whitelist: true })).map((e) => e.property);
    const foto = banco.fotoRef();
    expect(await erros({ estado: 'feita', fotos: [foto], marcas: [{ foto, arquivo: impressao('a'), imagem: impressao('b') }], mesmaFoto: true })).toEqual([]);
    expect(await erros({ estado: 'feita', fotos: [foto] })).toEqual([]);
    for (const marcas of [[{ foto, arquivo: 'curta' }], [{ foto, arquivo: impressao('a').toUpperCase() }], [{ arquivo: impressao('a') }], 'texto', Array(4).fill({ foto })]) expect(await erros({ estado: 'feita', marcas })).toEqual(['marcas']);
    expect(await erros({ estado: 'feita', mesmaFoto: 'sim' })).toEqual(['mesmaFoto']);
  });

  it('o envio da foto só devolve a impressão a quem confere a repetida', async () => {
    const arquivo = { buffer: Buffer.from('os bytes da foto'), originalname: 'foto.jpg', mimetype: 'image/jpeg', size: 16 };
    const guardada = { url: 'https://x/1.jpg', path: '1.jpg', mime: 'image/jpeg', tamanho: 16 };
    const porta = new MidiaController({ upload: async () => guardada } as unknown as MidiaService, banco.db);
    const mandar = () => porta.upload(quem.cozinheira, arquivo);
    expect(await mandar()).toEqual(guardada);
    await banco.certa(vitrine, banco.centro, { recusa_repetida: false });
    expect(await mandar()).toEqual(guardada);
    await banco.certa(vitrine, banco.centro, { versao: 2 });
    expect(await mandar()).toEqual({ ...guardada, arquivo: impressaoDoArquivo(arquivo.buffer) });
    // Só a empresa dela: a vizinha não muda nada.
    expect(await porta.upload({ ...quem.cozinheira, tenantId: banco.T2 }, arquivo)).toEqual(guardada);
    // O banco que falha não derruba o envio.
    const semBanco = new MidiaController({ upload: async () => guardada } as unknown as MidiaService, { execute: async () => { throw new Error('caiu'); } } as any);
    expect(await semBanco.upload(quem.cozinheira, arquivo)).toEqual(guardada);
  });

  it('a foto do servidor da loja sobe para a nuvem só na tarefa que se compara, e a impressão acompanha o endereço novo', async () => {
    process.env.EDGE_MODE = 'true';
    const midia = new MidiaService();
    const pedidas: string[] = [];
    (midia as any).temCloud = () => true;
    (midia as any).replicarViaNuvem = async (ref: string) => (pedidas.push(ref), semRede ? null : `https://nuvem.exemplo.com/storage/v1/object/public/midia/${ref.split('/').slice(-2).join('/')}`);
    let semRede = true;
    const processo = new MidiaReconcileProcessor(banco.db, midia);
    (processo as any).logger = { log: () => undefined, warn: (m: string) => { throw new Error(m); } };

    const [a, b, c] = [banco.fotoNaLoja(), banco.fotoNaLoja(), banco.fotoNaLoja()];
    const semCerta = await banco.tarefa(banco.centro, 'Foto do estoque');
    const parada = await banco.tarefa(banco.centro, 'Foto da chapa');
    await banco.certa(vitrine, banco.centro);
    await banco.certa(parada, banco.centro, { compara: false });
    const comparada = await banco.noDia(vitrine, banco.centro, HOJE, { fotos: [a, b], marcas: [{ foto: a, arquivo: impressao('a'), imagem: null }] });
    const outras = [await banco.noDia(semCerta, banco.centro, HOJE, { fotos: [c] }), await banco.noDia(parada, banco.centro, HOJE, { fotos: [c] })];

    await processo.reconciliar([T]);
    expect((await naTarefa(comparada)).fotos).toEqual([a, b]); // sem internet, tudo como estava
    semRede = false;
    await processo.reconciliar([T]);
    const { fotos, marcas } = await naTarefa(comparada);
    expect(fotos.every((f: string) => f.startsWith('https://nuvem.exemplo.com/'))).toBe(true);
    expect(marcas).toEqual([{ foto: fotos[0], arquivo: impressao('a'), imagem: null }]);
    expect((await banco.q(`select foto_ref from tarefa_instancia where id = $1`, [comparada]))[0].foto_ref).toBe(fotos[0]);
    for (const id of outras) expect((await naTarefa(id)).fotos).toEqual([c]);
    expect(pedidas).not.toContain(c);
    pedidas.length = 0;
    await processo.reconciliar([T]);
    expect(pedidas).toEqual([]); // o que já subiu não volta
  });

  it('a loja que ainda não tem a coluna não apaga o que a nuvem já sabe das fotos', async () => {
    const servidor = randomUUID();
    await banco.novo('equipamento', { id: servidor, tenant_id: T, unidade_id: banco.centro.id, tipo: 'servidor_local', nome: 'Servidor', token: `tok-${servidor}` });
    const foto = banco.fotoRef();
    const marcas = [{ foto, arquivo: impressao('doces'), imagem: null }];
    const id = await banco.noDia(vitrine, banco.centro, HOJE, { fotos: [foto], marcas });
    const linha = JSON.parse(JSON.stringify((await banco.q(`select * from tarefa_instancia where id = $1`, [id]))[0]));
    delete linha.fotos_marcas;
    const nova = { ...linha, id: randomUUID(), data: '2027-07-11' };
    const daLoja = [{ ...linha, motivo: 'mudou na loja', updated_at: new Date(Date.now() + 1000).toISOString() }, nova];
    const r: any = await new SyncService(banco.db).push({ tenantId: T, unidadeId: null, equipamentoId: servidor, token: 'tok' } as any, [{ tabela: 'tarefa_instancia', linhas: daLoja } as any]);
    expect(r.resultado.tarefa_instancia).toEqual({ aplicadas: 2, ignoradas: 0 });
    expect(await naTarefa(id)).toMatchObject({ marcas });
    expect((await banco.q(`select motivo from tarefa_instancia where id = $1`, [id]))[0].motivo).toBe('mudou na loja');
    expect((await naTarefa(nova.id)).marcas).toEqual([]);
    await banco.q('delete from sync_push_lock where equipamento_id = $1', [servidor]).catch(() => undefined);
  });
});
