// O QUE O SERVIDOR RESPONDE NAS PARTES "SALÃO" E "TREINOS", para os roteiros de tela (`frontend/roteiros/regras-do-salao.mjs` e
// `treino-da-equipe.mjs`; as aulas são gravadas por `treino-equipe/treino-roteiro-pg.spec.ts`): a loja do desenho
// (`mockups/regem-salao-e-treino.html`), a que ainda não contou nada, a que não diz a cidade e uma com nomes compridos e valores grandes. Cada
// chamada fica em `regras-do-salao-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de agora (V47,
// ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
//
// O relógio do Regem para em 19/01/2027, 10:40, e o roteiro para o do navegador no mesmo instante: toda data daqui é escrita ou contada dele.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { AvisoDaContaService } from '../aviso-da-conta/aviso-da-conta.service';
import { AGORA, BancoDoSalao, HOJE, onde, pelaPorta, recusaPelaPorta as recusa, SABADO, SABADO_PASSADO, SO_O_RELOGIO, URL_PG, type Conta, type LojaDoTeste, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('salao-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const AMANHA = '2027-01-20';

descrever('as respostas que o roteiro do salão usa (Postgres)', () => {
  const banco = new BancoDoSalao();
  const antes: Record<string, string | undefined> = {};
  const guardar = URL_PG ? respostasDoRoteiro('regras-do-salao-respostas.json') : () => undefined;
  let quem: QuemMexe;

  const { T } = banco;

  const aba = (u: AuthUser = quem.presidente): Promise<any> => banco.porta.aba(u, onde(u), {});
  const placa = (qual: string, loja = banco.centro, u = quem.presidente): Promise<any> => banco.porta.placa(u, onde(u), qual, { lojaId: loja.id });
  const noite = (id: string, loja = banco.centro): Promise<any> => banco.porta.noite(quem.presidente, null, id, { lojaId: loja.id });
  const cobrancas = (u: AuthUser = quem.presidente): Promise<any> => banco.porta.asCobrancas(u, onde(u), {});
  const ajustes = (loja: LojaDoTeste, u: AuthUser = quem.presidente): Promise<any> => banco.porta.lerAjustes(u, onde(u), { lojaId: loja.id });
  const produto = (nome: string, preco: number) => banco.novo('produto', { tenant_id: T, nome, tipo: 'produzido', preco_venda: preco });
  const versaoDe = async (loja: LojaDoTeste): Promise<number> => (await aba()).lojas.find((l: any) => l.id === loja.id).versao;
  const marcarItens = async (loja: LojaDoTeste, itens: Record<string, string | null>): Promise<any> =>
    banco.porta.marcarItens(quem.presidente, null, { lojaId: loja.id, versao: await versaoDe(loja), itens: Object.entries(itens).map(([id, tipo]) => ({ id, tipo })) });
  /** A lista de preços que a loja baixou do Cardápio de papel. */
  const folha = (precos: [string, string, number][], em: string) =>
    banco.novo('cardapio_papel', { tenant_id: T, tipo: 'porta', chave: 'porta', opcoes: '{}', precos: JSON.stringify(precos.map(([id, n, p]) => ({ c: `p:${id}`, n, p: [p] }))), criado_em: em });
  const fotoDaPorta = async (loja: LojaDoTeste, dia: string, em: string) => {
    const id = await banco.foto(quem.presidente, loja, 'preco', dia);
    await banco.q(`update salao_placa_foto set criado_em = $2 where id = $1`, [id, em]);
    return id;
  };

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'REGRAS_DO_SALAO', 'LEITOR_DE_PAPEIS']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    process.env.REGRAS_DO_SALAO = '1';
    process.env.LEITOR_DE_PAPEIS = '1';
    await banco.montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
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
    jest.setSystemTime(AGORA);
    await banco.limpar();
    quem = await banco.quemMexe();
  });

  it('a primeira vez, a loja sem a cidade no cadastro e a falha de dentro', async () => {
    guardar('aba · primeira vez', await aba());
    guardar('aba · primeira vez, gerente', await aba(quem.gerente));
    guardar('cobranças · primeira vez', await cobrancas());
    await banco.q(`delete from fiscal_config where unidade_id = $1`, [banco.norte.id]);
    guardar('aba · sem a cidade', await banco.contar(quem.presidente, banco.norte));
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
    aoLog.mockRestore();
  });

  it('a loja do desenho: as respostas, cada placa, a arte, a foto que entra, a que fica velha e a que sai', async () => {
    const { centro, norte } = banco;
    guardar('respostas · a Loja Centro contou', await banco.contar(quem.presidente, centro));
    guardar('recusa · as respostas mudaram', await recusa(() => banco.contar(quem.gerente, centro, { lotacao: 80 })));
    await banco.contar(quem.presidente, norte, { varanda: false, ingresso: true, lotacao: null });
    // A lista da porta foi baixada e fotografada; depois dela, a costela subiu.
    const costela = await produto('Costela no bafo', 89);
    await folha([[costela, 'Costela no bafo', 8900]], '2026-12-01T12:00:00Z');
    await fotoDaPorta(centro, '2026-12-01', '2026-12-01T13:00:00Z');
    await banco.q(`update produto set preco_venda = 94 where id = $1`, [costela]);
    const doCodigo = await banco.foto(quem.gerente, centro, 'codigo', '2027-01-10');
    await banco.foto(quem.gerente, centro, 'crianca', '2026-09-30');
    const daMulher = await banco.foto(quem.gerente, centro, 'mulher', '2026-12-15');
    await banco.porta.ficouVelha(quem.gerente, centro.id, daMulher, { lojaId: centro.id, motivo: 'O papel rasgou na pintura do banheiro' });
    for (const p of ['lotacao', 'alcool']) await banco.foto(quem.gerente, centro, p, '2027-01-04');
    for (const p of ['codigo', 'crianca']) await banco.foto(quem.gerenteDoNorte, norte, p, '2027-01-12');

    const cheia = await aba();
    guardar('aba · sem show', cheia);
    const da = (loja: LojaDoTeste) => Object.fromEntries(cheia.placas.filter((p: any) => p.lojaId === loja.id).map((p: any) => [p.placa, p.situacao]));
    expect(da(centro)).toEqual({
      alcool: 'ok', braile: 'falta', codigo: 'ok', couvert: 'falta', crianca: 'foto', fumar: 'conferindo', lotacao: 'ok', menor: 'falta', mulher: 'trocar', preco: 'trocar',
    });
    for (const p of cheia.placas) guardar(`placa · ${p.placa} · ${p.lojaId === centro.id ? 'centro' : 'norte'}`, await placa(p.placa, p.lojaId === centro.id ? centro : norte));
    guardar('placa · codigo, para a gerente', await placa('codigo', centro, quem.gerente));

    guardar('foto · do braile', await banco.porta.porFoto(quem.presidente, null, 'braile', { lojaId: centro.id, id: randomUUID(), fotoRef: banco.fotoRef() }));
    guardar('foto · do código, velha', await banco.porta.ficouVelha(quem.presidente, null, doCodigo, { lojaId: centro.id, motivo: 'A parede foi pintada' }));
    guardar('foto · do código, tirada', await banco.porta.tirarFoto(quem.presidente, null, doCodigo, { lojaId: centro.id }));
    guardar('aba · depois das fotos', await aba());
    guardar('recusa · a foto mudou', await recusa(() => banco.porta.ficouVelha(quem.presidente, null, doCodigo, { lojaId: centro.id, motivo: 'Tarde demais' })));
    guardar('recusa · a placa não vale mais', await recusa(() => banco.porta.placa(quem.presidente, null, 'braile', { lojaId: norte.id })));
    // Tudo em dia numa loja só: a do gerente do Norte, sem música.
    await banco.contar(quem.presidente, norte, { bebida: false, musica: false, varanda: false, lotacao: 60, versao: 1 });
    // A lista nova, com o preço de agora: a foto da que saiu no dia 1º mostraria o preço antigo. O dia já passou no relógio do banco, que carimba a foto.
    await folha([[costela, 'Costela no bafo', 9400]], '2026-12-20T12:00:00Z');
    for (const p of (await aba(quem.gerenteDoNorte)).placas) await banco.foto(quem.gerenteDoNorte, norte, p.placa);
    const emDia = await aba(quem.gerenteDoNorte);
    guardar('aba · tudo no lugar', emDia);
    expect(emDia.placas.map((p: any) => p.situacao)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });

  it('a noite de show: a que falta, a troca de turno, o curso, quem conta na porta, a pronta e a que passou', async () => {
    const { centro, norte } = banco;
    await banco.contar(quem.presidente, centro);
    await banco.contar(quem.presidente, norte, { varanda: false });

    const gente: Record<string, string> = {};
    for (const nome of ['Ana', 'Bia', 'Caio', 'Davi', 'Eva']) gente[nome] = await banco.pessoa(T, nome, centro, { funcao: nome === 'Eva' ? 'Recepção' : 'Garçom' });
    for (const nome of ['Ana', 'Bia']) await banco.naEscala(gente[nome], centro, AMANHA, '18:00', '22:00');
    for (const nome of ['Caio', 'Davi']) await banco.naEscala(gente[nome], centro, AMANHA, '22:00', '01:00');
    const curso = (nome: string, dia: string): Promise<any> => banco.porta.anotarCurso(quem.gerente, centro.id, gente[nome], { lojaId: centro.id, id: randomUUID(), dia });
    await curso('Ana', '2026-08-10');
    await curso('Bia', '2026-02-05');
    await curso('Davi', '2025-11-20');

    const { id } = await banco.show(quem.presidente, centro, AMANHA);
    await banco.show(quem.gerenteDoNorte, norte, SABADO, { couvert: null });
    const passada = await banco.show(quem.presidente, centro, SABADO_PASSADO);
    const semShow = await banco.show(quem.presidente, norte, '2027-01-09');
    await banco.porta.desmarcar(quem.presidente, null, semShow.id, { lojaId: norte.id, naoTeve: true, versao: 1 });
    const cheia = await aba();
    guardar('aba · show amanhã', cheia);
    guardar('aba · show amanhã, gerente', await aba(quem.gerente));
    expect(cheia.noites.map((n: any) => [n.loja, n.dia, n.chegando, n.faltam.length])).toEqual([['Loja Centro', AMANHA, true, 3], ['Loja Norte', SABADO, false, 1]]);

    const deAmanha = await noite(id);
    guardar('noite · amanhã', deAmanha);
    expect(deAmanha.troca).toMatchObject({ b: { nome: expect.stringMatching(/Caio|Davi/) } });
    guardar('noite · passada', await noite(passada.id));
    guardar('placa · couvert, com o show', await placa('couvert'));
    guardar('recusa · já tem show nesse dia', await recusa(() => banco.show(quem.presidente, centro, AMANHA)));
    guardar('recusa · o show fora do horário', await recusa(() => banco.show(quem.presidente, centro, '2027-01-30', { tocaAte: '03:00' })));

    const daPessoa = (nome: string): Promise<any> => banco.porta.pessoa(quem.presidente, null, gente[nome], { lojaId: centro.id });
    for (const nome of ['Ana', 'Bia', 'Caio', 'Davi']) guardar(`pessoa · ${nome}`, await daPessoa(nome));
    expect((await Promise.all(['Ana', 'Bia', 'Caio', 'Davi'].map(daPessoa))).map((p) => p.situacao)).toEqual(['ok', 'perto', 'nunca', 'vencido']);
    const comCurso = await banco.porta.anotarCurso(quem.presidente, null, gente.Caio, { lojaId: centro.id, id: randomUUID(), dia: '2027-01-18' });
    guardar('pessoa · Caio, com o curso', comCurso);
    guardar('noite · com o curso do Caio', await noite(id));
    guardar('pessoa · Caio, desfeito', await banco.porta.desfazerCurso(quem.presidente, null, (comCurso as any).curso.id, { lojaId: centro.id }));
    await curso('Caio', '2027-01-18');

    guardar('noite · com quem conta na porta', await banco.porta.naPorta(quem.presidente, null, id, { lojaId: centro.id, pessoaId: gente.Eva, versao: 1 }));
    await banco.foto(quem.gerente, centro, 'couvert');
    guardar('noite · pronta', await noite(id));
    guardar('aba · a noite pronta', await aba());
    guardar('noite · mudada', await banco.porta.mudarNoite(quem.presidente, null, id, { lojaId: centro.id, tocaDe: '21:00', tocaAte: '23:30', abre: '18:00', fecha: '01:00', couvert: 1500, versao: 2 }));
    guardar('recusa · a noite mudou', await recusa(() => banco.porta.naPorta(quem.presidente, null, id, { lojaId: centro.id, pessoaId: null, versao: 1 })));
    guardar('noite · marcada', await banco.show(quem.presidente, centro, '2027-01-29', { tocaDe: '21:00', tocaAte: '23:30', couvert: 1500 }));
    guardar('aba · com o show novo', await aba());
    guardar('noite · desmarcada', await banco.porta.desmarcar(quem.presidente, null, id, { lojaId: centro.id, naoTeve: false, versao: 3 }));
    guardar('recusa · a noite não está mais marcada', await recusa(() => noite(id)));
    guardar('aba · sem o show de amanhã', await aba());
    guardar('noite · não teve show', await banco.porta.desmarcar(quem.presidente, null, passada.id, { lojaId: centro.id, naoTeve: true, versao: 1 }));
    guardar('aba · não teve show', await aba());

    // A regra do curso esperando a DMS: a noite não o pede, e diz por quê.
    await banco.q(`update vencimento_regra set conferida_em = '2026-06-01' where tipo = 'salao_curso'`);
    const outra = await banco.show(quem.presidente, centro, SABADO);
    guardar('noite · a DMS está conferindo o curso', await noite(outra.id));
  });

  it('as cobranças da conta: o que perguntar do cardápio, cada caso, a decisão e quem só vê a loja dele; e o aviso na hora de lançar', async () => {
    const { centro, norte } = banco;
    await banco.contar(quem.presidente, centro);
    await banco.contar(quem.presidente, norte);
    const [couvert, minima, multa, costela, agua] = [
      await produto('Couvert artístico', 12), await produto('Consumação mínima', 60), await produto('Multa por comanda perdida', 100), await produto('Costela no bafo', 89), await produto('Água sem gás', 6),
    ];
    guardar('cobranças · nada ainda', await cobrancas());
    const ditos = await marcarItens(centro, { [couvert]: 'couvert', [minima]: 'minima', [multa]: 'nada' });
    guardar('cobranças · itens ditos', ditos);
    await marcarItens(centro, { [multa]: 'multa' });
    await marcarItens(norte, { [couvert]: 'couvert' });
    guardar('recusa · os itens mudaram', await recusa(() => banco.porta.marcarItens(quem.presidente, null, { lojaId: centro.id, versao: 1, itens: [{ id: couvert, tipo: 'nada' }] })));
    guardar('recusa · o item saiu do cardápio', await recusa(() => banco.porta.marcarItens(quem.presidente, null, { lojaId: centro.id, versao: 3, itens: [{ id: randomUUID(), tipo: 'couvert' }] })));

    await folha([[costela, 'Costela no bafo', 7900]], '2026-11-01T12:00:00Z');
    await fotoDaPorta(centro, '2026-11-02', '2026-11-02T12:00:00Z');
    const aConta = (o: Conta) => banco.conta({ minutos: 90, ...o });
    await aConta({ mesa: '4', linhas: [[couvert, 2, 12]] });
    await aConta({ em: '2027-01-17T03:10:00Z', mesa: '7', linhas: [[couvert, 1, 12], [agua, 1, 6]] });
    await aConta({ em: '2027-01-16T01:15:00Z', mesa: '2', linhas: [[multa, 1, 100]] });
    await aConta({ em: '2027-01-15T01:15:00Z', mesa: '9', linhas: [[costela, 2, 89]] });
    for (const hora of ['12:05', '12:40']) await banco.conta({ em: `2027-01-14T${hora}:00Z`, taxa: 10, linhas: [[agua, 2, 6]] });
    // No Norte, numa noite de vinte mesas, a água saiu em dezoito: pode ser que ela vá à mesa sem ninguém pedir.
    for (let i = 1; i <= 20; i++)
      await aConta({ loja: norte, em: `2027-01-17T01:${String(i).padStart(2, '0')}:00Z`, mesa: String(i), linhas: i <= 18 ? [[agua, 1, 6]] : [[i === 19 ? couvert : agua, 1, i === 19 ? 12 : 6]] });

    const tudo = await cobrancas();
    guardar('cobranças · presidente', tudo);
    expect(tudo.cobrancas.map((c: any) => [c.loja, c.tipo, c.situacao])).toEqual(
      expect.arrayContaining([
        ['Loja Centro', 'minima', 'conferir'], ['Loja Centro', 'couvert', 'conferir'], ['Loja Centro', 'balcao', 'conferir'], ['Loja Centro', 'multa', 'conferir'], ['Loja Centro', 'precos', 'conferir'],
        ['Loja Norte', 'couvert', 'conferir'], ['Loja Norte', 'sem_pedir', 'perguntar'],
      ]),
    );
    guardar('cobranças · gerente', await cobrancas(quem.gerente));

    const doTipo = (tipo: string) => tudo.cobrancas.find((c: any) => c.tipo === tipo && c.loja === 'Loja Centro');
    const decidir = (c: any, o: object): Promise<any> => banco.porta.decidir(quem.presidente, null, { lojaId: c.lojaId, id: randomUUID(), tipo: c.tipo, chave: c.chave, ate: c.ate, ...o });
    guardar('cobranças · a multa resolvida', await decidir(doTipo('multa'), { situacao: 'resolvida' }));
    const semErro = await decidir(doTipo('couvert'), { situacao: 'naoera', motivo: 'Teve show, e a noite não foi marcada' });
    guardar('cobranças · o couvert não era erro', semErro);
    const decidida = semErro.cobrancas.find((c: any) => c.situacao === 'naoera');
    guardar('cobranças · a decisão desfeita', await banco.porta.desfazerDecisao(quem.presidente, null, decidida.id, { lojaId: centro.id }));
    guardar('recusa · a cobrança mudou', await recusa(() => decidir(doTipo('multa'), { situacao: 'resolvida' })));
    guardar('recusa · a decisão não está mais aqui', await recusa(() => banco.porta.desfazerDecisao(quem.presidente, null, randomUUID(), { lojaId: centro.id })));

    // O aviso na hora de lançar, na loja que marcou os três itens.
    const aviso = new AvisoDaContaService(banco.db);
    guardar('aviso · ligado', await aviso.ler(T, centro.id));
    await banco.show(quem.presidente, centro, HOJE);
    guardar('aviso · com show hoje', await aviso.ler(T, centro.id));
    guardar('aviso · desligado', await aviso.ler(T, null));
    guardar('aviso · os itens', { couvert, minima, multa, costela });
  });

  it('o curso que a lei pede: a hora sem ninguém treinado, a foto lida, o certificado guardado e o aviso a uma pessoa', async () => {
    const { centro, norte } = banco;
    await banco.contar(quem.presidente, centro);
    await banco.contar(quem.presidente, norte, { varanda: false });
    const oCurso = (u: AuthUser = quem.presidente): Promise<any> => banco.porta.oCurso(u, onde(u), {}) as any;
    guardar('curso · ninguém fez', await oCurso());

    const gente: Record<string, string> = {};
    for (const [nome, funcao] of [['Ana', 'Atendente'], ['Bia', 'Atendente'], ['Caio', 'Atendente'], ['Davi', 'Balcão'], ['Eva', 'Recepção']]) gente[nome] = await banco.pessoa(T, nome, centro, { funcao });
    const curso = (nome: string, dia: string, o: object = {}): Promise<any> => banco.porta.anotarCurso(quem.gerente, centro.id, gente[nome], { lojaId: centro.id, id: randomUUID(), dia, ...o }) as any;
    await curso('Ana', '2026-08-10');
    await curso('Bia', '2026-02-05');
    await curso('Davi', '2025-11-20');
    for (const nome of ['Ana', 'Bia']) await banco.naEscala(gente[nome], centro, AMANHA, '11:00', '17:00');
    await banco.naEscala(gente.Caio, centro, AMANHA, '17:00', '23:00');
    await banco.naEscala(gente.Eva, centro, SABADO, '18:00', '23:00');
    const cheio = await oCurso();
    guardar('curso · presidente', cheio);
    guardar('curso · gerente', await oCurso(quem.gerente));
    expect(cheio.lojas.map((l: any) => [l.nome, l.descobertas.map((d: any) => [d.dia, !!d.troca])])).toEqual([['Loja Centro', [[AMANHA, true], [SABADO, false]]], ['Loja Norte', []]]);

    const foto: any = { buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), mimetype: 'image/png', originalname: 'certificado.png', size: 16 };
    const ler = async (lida: object): Promise<any> => {
      banco.leitura.resposta = { texto: JSON.stringify({ curso: '', dia: null, ...lida }) };
      return banco.porta.lerCertificado(quem.gerente, centro.id, { lojaId: centro.id }, foto);
    };
    guardar('leitura · o certificado', await ler({ especie: 'certificado', dia: '2027-01-15' }));
    guardar('leitura · sem o dia', await ler({ especie: 'certificado' }));
    guardar('leitura · papel de saúde', await ler({ especie: 'saude' }));
    guardar('leitura · outro curso', await ler({ especie: 'certificado', dia: '2027-01-15', curso: 'Manipulação de alimentos' }));
    guardar('leitura · outra coisa', await ler({ especie: 'outro' }));
    banco.leitura.resposta = { motivo: 'A leitura demorou demais. Preencha os campos.' };
    guardar('leitura · não li', await banco.porta.lerCertificado(quem.gerente, centro.id, { lojaId: centro.id }, foto));

    const avisar = (nome: string, o: object = {}): Promise<any> => banco.porta.avisarDoCurso(quem.gerente, centro.id, gente[nome], { lojaId: centro.id, id: randomUUID(), cursoId: null, texto: cheio.pessoas.find((p: any) => p.nome === nome).aviso, ...o }) as any;
    guardar('recado · o curso da Eva', await avisar('Eva'));
    guardar('curso · a Eva avisada', await oCurso());
    guardar('recusa · o curso mudou no meio', await recusa(() => avisar('Davi')));
    guardar('pessoa · Caio, com o certificado', await curso('Caio', '2027-01-15', { fotoRef: banco.fotoRef() }));
    guardar('curso · com o certificado do Caio', await oCurso());
    await banco.q(`update vencimento_regra set conferida_em = '2026-06-01' where tipo = 'salao_curso'`);
    guardar('curso · a DMS está conferindo', await oCurso());
  });

  it('a noite chegou: a lista e as cobranças com "enviar" e o número, a pergunta, o som e o que aparece em Tarefas', async () => {
    const { centro, norte } = banco;
    await banco.contar(quem.presidente, centro);
    await banco.contar(quem.presidente, norte);
    const ana = await banco.pessoa(T, 'Ana', centro, { funcao: 'Garçom' });
    await banco.naEscala(ana, centro, HOJE, '10:00', '16:00');
    const { id: deHoje } = await banco.show(quem.presidente, centro, HOJE);
    const daAna = banco.quemE(ana, centro);
    const preparar = (o: object): Promise<any> => banco.porta.prepararRecado(quem.presidente, null, { lojaId: centro.id, id: randomUUID(), noiteId: null, paraId: ana, ...o }) as any;
    const enviar = (r: any, escrito = r.frase): Promise<any> => banco.porta.enviarRecado(quem.presidente, null, r.id, { lojaId: centro.id, escrito }) as any;
    guardar('para mim · nada', await banco.recados.paraMim(daAna));
    guardar('aba · show hoje', await aba());
    guardar('noite · hoje', await noite(deHoje));

    const daLista = await preparar({ tipo: 'lista', noiteId: deHoje });
    guardar('recado · a lista', daLista);
    guardar('recusa · a frase errada', await recusa(() => enviar(daLista, 'enviar')));
    await banco.foto(quem.gerente, centro, 'couvert');
    guardar('recusa · a lista mudou', await recusa(() => enviar(daLista)));
    guardar('recado · a lista, mandada', await enviar(daLista));
    guardar('noite · a lista mandada', await noite(deHoje));

    const som = (o: object = {}): Promise<any> => banco.porta.reclamouDoSom(quem.presidente, null, { lojaId: centro.id, id: randomUUID(), ...o }) as any;
    jest.setSystemTime(new Date('2027-01-10T01:20:00Z')); // 22:20 do dia 9
    await som();
    jest.setSystemTime(AGORA);
    const sons = await som();
    guardar('som · reclamou', sons);
    expect(sons.map((s: any) => [s.dia, s.hora, s.vez])).toEqual([[HOJE, '10:40', 2], ['2027-01-09', '22:20', 1]]);
    guardar('aba · o vizinho reclamou', await aba());
    guardar('som · baixou', await banco.porta.baixouOSom(quem.presidente, null, sons[0].id, { lojaId: centro.id }));
    guardar('aba · o som baixou', await aba());
    guardar('som · desfeito', await banco.porta.desfazerOSom(quem.presidente, null, sons[0].id, { lojaId: centro.id }));
    guardar('recusa · a hora ainda não chegou', await recusa(() => som({ hora: '11:30' })));

    const multa = await produto('Multa por comanda perdida', 100);
    guardar('recusa · nada a mandar', await recusa(() => preparar({ tipo: 'cobrancas' })));
    await marcarItens(centro, { [multa]: 'multa' });
    await banco.conta({ em: '2027-01-16T01:15:00Z', mesa: '2', minutos: 90, linhas: [[multa, 1, 100]] });
    const antes = await cobrancas();
    guardar('cobranças · uma multa', antes);
    const daCobranca = antes.cobrancas.find((c: any) => c.tipo === 'multa');
    guardar('recado · a pergunta', await banco.porta.perguntar(quem.presidente, null, { lojaId: centro.id, id: randomUUID(), tipo: 'multa', chave: daCobranca.chave, paraId: ana, texto: `Ana, ${daCobranca.pergunta}` }));
    guardar('cobranças · perguntada', await cobrancas());
    const doResumo = await preparar({ tipo: 'cobrancas' });
    guardar('recado · as cobranças', doResumo);
    guardar('recado · as cobranças, mandadas', await enviar(doResumo));
    guardar('cobranças · o resumo mandado', await cobrancas());

    const paraEla = await banco.recados.paraMim(daAna);
    guardar('para mim · três recados', paraEla);
    expect(paraEla.recados.map((r: any) => r.tipo).sort()).toEqual(['cobrancas', 'lista', 'pergunta']);
    guardar('para mim · depois do Vi', await banco.recados.vi(daAna, paraEla.recados[0].id));
  });

  it('os ajustes: cada loja, o servidor da loja antigo, o que o gerente vê, o que se grava e o outro presidente', async () => {
    const { centro, norte } = banco;
    await banco.contar(quem.presidente, centro);
    await banco.contar(quem.presidente, norte, { varanda: false });
    const servidor = await banco.novo('equipamento', { tenant_id: T, unidade_id: norte.id, tipo: 'servidor_local', nome: 'Servidor da loja', token: randomUUID(), ativo: true });
    try {
      await banco.q(`insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, recebido_em) values ($1, $2, $3, '1.30.24', $4)`, [servidor, T, norte.id, AGORA.toISOString()]);
      const doCentro = await ajustes(centro);
      guardar('ajustes · centro', doCentro);
      const doNorte = await ajustes(norte);
      guardar('ajustes · norte', doNorte);
      expect([doCentro.lojaSemAviso, doNorte.lojaSemAviso, doCentro.temVaranda, doNorte.temVaranda]).toEqual([null, '1.30.26', true, false]);
      guardar('ajustes · gerente', await ajustes(centro, quem.gerente));
      const mudar = (o: object): Promise<any> => banco.porta.mudarAjustes(quem.presidente, null, { lojaId: centro.id, versao: 1, ...o });
      const salvos = await mudar({ fotoMeses: 6, avisarNaComanda: false });
      guardar('ajustes · salvos', salvos);
      expect(salvos).toMatchObject({ fotoMeses: 6, avisarNaComanda: false, versao: 2 });
      guardar('recusa · os ajustes mudaram', await recusa(() => mudar({ baixarSom: '23:00' })));
    } finally {
      await banco.q(`delete from edge_status where equipamento_id = $1`, [servidor]);
      await banco.q(`delete from equipamento where id = $1`, [servidor]);
    }
  });

  it('nomes compridos e valores grandes: o que mais aperta a tela', async () => {
    const { centro, norte } = banco;
    const nomes = [[centro, 'Loja da Avenida das Palmeiras, esquina com a praça da estação'], [norte, 'Loja Norte']] as const;
    for (const [loja, nome] of nomes) await banco.q(`update unidade set nome = $2 where id = $1`, [loja.id, nome]);
    await banco.contar(quem.presidente, centro, { quilo: true, ingresso: true, lotacao: 48_500, reformaEm: '2026-12-20' });
    await banco.contar(quem.presidente, norte);
    await banco.foto(quem.presidente, centro, 'codigo', '2026-12-01');
    const longa = await banco.foto(quem.presidente, centro, 'mulher', '2027-01-04');
    await banco.porta.ficouVelha(quem.presidente, null, longa, { lojaId: centro.id, motivo: 'A tinta da parede descolou o papel do banheiro feminino, e quem limpa jogou fora sem avisar ninguém da gerência da casa' });

    const pessoas: string[] = [];
    for (const nome of ['Maria Aparecida dos Santos Albuquerque Cavalcanti', 'João Guilherme Figueiredo de Vasconcellos Neto', 'Ana', 'Francisca das Chagas Rodrigues do Nascimento'])
      pessoas.push(await banco.pessoa(T, nome, centro, { funcao: 'Atendimento de salão, varanda e recepção' }));
    for (const p of pessoas.slice(0, 2)) await banco.naEscala(p, centro, AMANHA, '18:00', '22:30');
    for (const p of pessoas.slice(2)) await banco.naEscala(p, centro, AMANHA, '22:30', '04:00');
    await banco.porta.anotarCurso(quem.presidente, null, pessoas[0], { lojaId: centro.id, id: randomUUID(), dia: '2026-08-10' });
    await banco.porta.anotarCurso(quem.presidente, null, pessoas[1], { lojaId: centro.id, id: randomUUID(), dia: '2026-08-11' });
    const { id } = await banco.show(quem.presidente, centro, AMANHA, { tocaAte: '03:30', fecha: '04:00', couvert: 1_000_000 });
    await banco.porta.naPorta(quem.presidente, null, id, { lojaId: centro.id, pessoaId: pessoas[3], versao: 1 });
    for (let i = 0; i < 24; i++) await banco.show(quem.presidente, i % 2 ? centro : norte, `2027-02-${String(1 + i).padStart(2, '0')}`);
    guardar('aba · nomes compridos', await aba());
    guardar('noite · nomes compridos', await noite(id));
    guardar('pessoa · nome comprido', await banco.porta.pessoa(quem.presidente, null, pessoas[0], { lojaId: centro.id }));
    guardar('placa · couvert, nomes compridos', await placa('couvert'));
    guardar('placa · mulher, nomes compridos', await placa('mulher'));

    const banquete = await produto('Banquete de casamento com serviço de salão, varanda e recepção para quinhentos convidados', 1_234_567.89);
    const multa = await produto('Multa por comanda perdida, extraviada ou rasgada dentro do estabelecimento', 1_234_567.89);
    const minima = await produto('Consumação mínima da mesa grande', 60);
    await marcarItens(centro, { [multa]: 'multa' });
    for (let i = 0; i < 34; i++) await banco.conta({ em: `2027-01-16T${String(i % 3).padStart(2, '0')}:${String(10 + i).padStart(2, '0')}:00Z`, minutos: 90, mesa: `Varanda dos fundos ${i + 1}`, linhas: [[multa, 1, 1_234_567.89], [banquete, 1, 89]] });
    const grandes = await cobrancas();
    guardar('cobranças · nomes compridos', grandes);
    expect(grandes.cobrancas[0]).toMatchObject({ tipo: 'multa', totalDeContas: 34, aMais: 34 * 123_456_789 });
    expect([grandes.cobrancas[0].contas.length, grandes.lojas[0].parecem.map((x: any) => x.id)]).toEqual([30, [minima]]);
    guardar('ajustes · nomes compridos', await ajustes(centro));
  });
});
