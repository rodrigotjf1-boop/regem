// O QUE O SERVIDOR RESPONDE NAS FOTOS, para o roteiro de tela (`frontend/roteiros/padrao-por-foto.mjs`) e para o `check:padrao-por-foto`: a loja do
// desenho (`mockups/regem-camera-e-foto.html`), a primeira vez, cada estado da leitura, o que a pessoa faz, a foto repetida que a tarefa recusa, o
// aviso que chega à cozinha e uma loja com nomes compridos. Cada chamada fica em `padrao-por-foto-respostas.json`; em toda rodada esta spec confere
// que os campos guardados continuam os de agora (V47, ERR-1919). Para gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL.
//
// O relógio do Regem para em 12/07/2027, 10:00, e o roteiro para o do navegador no mesmo instante.
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { somarDias } from '../../common/data';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { recusaPelaPorta as recusa } from '../regras-do-salao/banco-do-salao.teste-spec';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { AsFotos, NAO, NAO_DEU, SIM } from './as-fotos.teste-spec';
import { AGORA, BancoDaFoto, HOJE, impressao, onde, SO_O_RELOGIO, URL_PG, type LojaDoTeste, type QuemMexe } from './banco-da-foto.teste-spec';
import type { Resposta } from './contas-das-fotos';
import { doPrototipoDaFoto } from './prototipo-da-foto.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('fotos-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const D = doPrototipoDaFoto();
const TIPO: Record<string, string> = { Prato: 'prato', Vitrine: 'vitrine', Limpeza: 'limpeza', 'Salão': 'salao' };
const TAREFA: Record<string, string> = { dacasa: 'Foto do burger na passagem', vitrine: 'Foto da vitrine de doces', bancada: 'Foto da bancada no fechamento', salao: 'Foto do salão pronto' };
const BURGER = TAREFA.dacasa;
const emUtc = (dia: string, hora: string): string => new Date(`${dia}T${hora}:00-03:00`).toISOString();

interface NoBanco {
  loja: LojaDoTeste;
  /** O modelo do desenho: dacasa, vitrine, bancada ou salao. */
  m: string;
  dia: string;
  hora: string;
  r?: Resposta[];
  gente?: boolean;
  repetida?: string;
}

descrever('as respostas que o roteiro das fotos usa (Postgres)', () => {
  const banco = new BancoDaFoto();
  const tela = new AsFotos(banco);
  const { graph, midia } = tela;
  const { T } = banco;
  const antes = process.env.PADRAO_POR_FOTO;
  const guardar = URL_PG ? respostasDoRoteiro('padrao-por-foto-respostas.json') : () => undefined;
  let quem: QuemMexe;
  /** Por loja e modelo: a tarefa e a certa dela. */
  const daLoja = new Map<string, { def: string; certa: string }>();
  const chave = (loja: LojaDoTeste, m: string) => `${loja.id}:${m}`;

  const ajustes = (u: AuthUser): Promise<any> => tela.porta.lerAjustes(u, {}) as any;
  const tarefas = (u: AuthUser, loja: LojaDoTeste): Promise<any> => tela.porta.tarefas(u, onde(u), { lojaId: loja.id }) as any;
  const mandar = (u: AuthUser, loja: LojaDoTeste, certa: string, o: object): Promise<any> => tela.porta.mandar(u, onde(u), certa, { lojaId: loja.id, id: randomUUID(), ...o }) as any;
  const certo = (u: AuthUser, id: string, o: object): Promise<any> => tela.porta.certo(u, onde(u), id, { lojaId: banco.centro.id, ...o }) as any;

  beforeAll(async () => {
    await banco.montar();
    tela.ligar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    if (antes === undefined) delete process.env.PADRAO_POR_FOTO;
    else process.env.PADRAO_POR_FOTO = antes;
    await banco.desmontar();
  });
  beforeEach(async () => {
    process.env.PADRAO_POR_FOTO = '1';
    await banco.limpar();
    tela.limpar();
    daLoja.clear();
    quem = await banco.quemMexe();
  });

  /** As quatro fotos certas do desenho, nas duas lojas, com o dia em que cada uma começou a valer. */
  const comAsCertas = async () => {
    for (const loja of [banco.centro, banco.norte])
      for (const [m, c] of Object.entries(D.modelos)) {
        const def = await banco.tarefa(loja, TAREFA[m]);
        const certa = await banco.certa(def, loja, { nome: c.n, tipo: TIPO[c.tipo], pontos: JSON.stringify(c.pontos), url: midia.foto(), vale_desde: emUtc(c.de, '09:00') });
        daLoja.set(chave(loja, m), { def, certa });
      }
  };
  /** Uma foto já lida, como a rotina a deixa. */
  const lida = async (f: NoBanco) => {
    const { def, certa } = daLoja.get(chave(f.loja, f.m))!;
    const foto = midia.foto();
    const em = emUtc(f.dia, f.hora);
    const instancia = await banco.noDia(def, f.loja, f.dia, { fotos: [foto], em });
    await banco.novo('foto_conferida', {
      tenant_id: T, unidade_id: f.loja.id, foto_certa_id: certa, tarefa_def_id: def, tarefa_instancia_id: instancia, foto, dia: f.dia, tirada_em: em, tentativas: 1, criado_em: em,
      situacao: f.repetida ? 'repetida' : 'lida', repetida_de: f.repetida ?? null, respostas: f.r ? JSON.stringify(f.r) : null, tem_gente: f.r ? !!f.gente : null, lida_em: em,
    });
  };
  /** As fotos do desenho e, em volta delas, as das quatro semanas dele. */
  const aLojaDoDesenho = async () => {
    await comAsCertas();
    const lojas = { c: banco.centro, n: banco.norte } as Record<string, LojaDoTeste>;
    const RESPOSTA = new Map<unknown, Resposta>([[1, SIM], [0, NAO], [null, NAO_DEU]]);
    for (const f of D.fotos) await lida({ loja: lojas[f.lj], m: f.m, dia: f.d, hora: f.h, r: f.r?.map((x: unknown) => RESPOSTA.get(x)), gente: !!f.gente, repetida: f.rep });
    const conta = (f: any) => f.r && !f.r.includes(null);
    for (const [lj, semanas] of Object.entries(D.semanas))
      for (const [i, [iguais, total]] of semanas.entries()) {
        const ate = somarDias(HOJE, -7 * (semanas.length - 1 - i));
        const de = somarDias(ate, -6);
        const daSemana = D.fotos.filter((f) => f.lj === lj && f.d >= de && f.d <= ate);
        const jaIguais = daSemana.filter((f) => conta(f) && !f.r.includes(0)).length;
        const jaForam = daSemana.filter(conta).length;
        let diferentes = total - jaForam - (iguais - jaIguais);
        let faltam = total - jaForam;
        for (let n = 0; n < 28 && faltam > 0; n++) {
          const dia = somarDias(de, n % 7);
          const m = Object.keys(D.modelos)[Math.floor(n / 7)];
          if (D.fotos.some((f) => f.lj === lj && f.m === m && f.d === dia)) continue;
          // As diferentes, só até o dia em que a certa foi mandada: o que veio depois é do desenho.
          const naoBate = diferentes > 0 && dia < '2027-07-08';
          await lida({ loja: lojas[lj], m, dia, hora: '09:15', r: D.modelos[m].pontos.map((_, k) => (naoBate && !k ? NAO : SIM)) });
          if (naoBate) diferentes--;
          faltam--;
        }
        expect([lj, i, faltam, diferentes]).toEqual([lj, i, 0, 0]);
      }
    for (const { certa } of daLoja.values()) {
      const [{ loja }] = await banco.q('select unidade_id::text as loja from foto_certa where id = $1', [certa]);
      await banco.novo('foto_recado', { id: randomUUID(), tenant_id: T, unidade_id: loja, foto_certa_id: certa, quando: 'agora', sai_em: '2027-07-08T22:00:00Z', saiu_em: '2027-07-08T22:00:00Z', criado_em: '2027-07-08T22:00:00Z' });
    }
    graph.franquia = { mes: '2027-07', usados: D.usadas, total: D.cota };
    await graph.guardarFranquia();
    await banco.novo('camera_foto_ajuste', { tenant_id: T, leitura: 'pronta', leitura_em: AGORA.toISOString() });
    await banco.noTurno(quem.cozinheira.colaboradorId, banco.centro, HOJE);
  };

  it('a primeira vez: sem foto certa, a primeira guardada e o que volta com o que arrumar', async () => {
    guardar('aba · primeira vez', await tela.aba(quem.presidente));
    guardar('aba · primeira vez do gerente', await tela.aba(quem.gerente));
    guardar('tarefas · nenhuma', await tarefas(quem.gerente, banco.centro));
    const def = await banco.tarefa(banco.centro, BURGER);
    await banco.tarefa(banco.centro, TAREFA.vitrine);
    await banco.noDia(def, banco.centro, somarDias(HOJE, -1), { fotos: [midia.foto()] });
    guardar('tarefas · centro', await tarefas(quem.gerente, banco.centro));
    guardar('recusa · o ponto fala de pessoa', await recusa(() => tela.guardar(quem.gerente, def, { pontos: ['Molho à vista', 'Touca na cabeça da cozinheira'] })));
    const primeira = await tela.guardar(quem.gerente, def);
    guardar('feito · a certa guardada', primeira);
    guardar('recusa · mudou no meio', await recusa(() => tela.guardar(quem.gerente, def, { nome: 'Outro nome' })));
    guardar('aba · só a certa', await tela.aba(quem.gerente));
    guardar('tarefas · uma com foto certa', await tarefas(quem.gerente, banco.centro));
    await banco.tarefa(banco.norte, BURGER);
    const [doNorte] = await tarefas(quem.presidente, banco.norte);
    guardar('tarefas · norte', await tarefas(quem.presidente, banco.norte));
    guardar(
      'feito · copiada para o Norte',
      await tela.porta.copiar(quem.presidente, null, primeira.certa.id, { lojaId: banco.centro.id, id: randomUUID(), paraLojaId: banco.norte.id, paraTarefaId: doNorte.id, versao: 0 }),
    );
    guardar('feito · parou de conferir', await tela.porta.tirar(quem.gerente, onde(quem.gerente), primeira.certa.id, { lojaId: banco.centro.id }));
  });

  it('a loja do desenho: as fotos, a semana, o mês e o que pede a pessoa', async () => {
    await aLojaDoDesenho();
    const aba = await tela.aba(quem.presidente);
    guardar('aba · presidente', aba);
    guardar('aba · gerente', await tela.aba(quem.gerente));
    // Os números do desenho.
    expect(aba.semanas.map((s: any) => s.semanas.map((x: any) => [x.iguais, x.total]))).toEqual([D.semanas.c, D.semanas.n]);
    expect(aba.semanas.map((s: any) => s.caiHa)).toEqual([0, 3]);
    expect([aba.mes.usadas, aba.mes.total, aba.mes.acabam]).toEqual([D.usadas, D.cota, D.contas.acabam]);
    const situacoes = ['diferente', 'repetida', 'escura', 'igual'];
    for (const s of situacoes) guardar(`foto · ${s}`, await tela.gaveta(quem.presidente, aba.fotos.find((f: any) => f.situacao === s).id, aba.fotos.find((f: any) => f.situacao === s).lojaId === banco.norte.id ? banco.norte : banco.centro));
    const comGente = aba.fotos.find((f: any) => f.nome === 'Salão pronto' && f.lojaId === banco.norte.id && f.dia === HOJE);
    guardar('foto · com gente', await tela.gaveta(quem.presidente, comGente.id, banco.norte));
    expect(JSON.stringify(aba)).not.toContain('midia.exemplo.com/regem/'); // o endereço da foto da tarefa só sai na gaveta
  });

  it('o que a pessoa faz: mandar a certa, pedir outra e "está certo assim"', async () => {
    await aLojaDoDesenho();
    const aba = await tela.aba(quem.presidente);
    const burger = aba.pede.find((p: any) => p.faz === 'mandar' && p.lojaId === banco.norte.id);
    guardar('feito · mandada agora', await mandar(quem.presidente, banco.norte, burger.id, { quando: 'agora', pontos: burger.faltam }));
    guardar('feito · mandada antes do turno', await mandar(quem.presidente, banco.centro, daLoja.get(chave(banco.centro, 'dacasa'))!.certa, { quando: 'turno', pontos: [0] }));
    guardar('recusa · sem turno', await recusa(() => mandar(quem.presidente, banco.norte, burger.id, { quando: 'turno', pontos: [0] })));
    const repetida = aba.fotos.find((f: any) => f.situacao === 'repetida');
    guardar('feito · pedida outra', await tela.porta.outra(quem.presidente, null, repetida.id, { lojaId: repetida.lojaId }));
    guardar('foto · já pediram outra', await tela.gaveta(quem.presidente, repetida.id, banco.centro));
    guardar('aba · depois de mandar e pedir', await tela.aba(quem.presidente));

    // O que chega à tela da cozinha.
    await tela.volta();
    guardar('cozinha · avisos', await new AlertaKdsService(banco.db, new EventEmitter2()).pendentes(T, banco.norte.id));

    // Diferente, na loja do gerente: a leitura errou, e o jeito mudou.
    const { def } = daLoja.get(chave(banco.centro, 'dacasa'))!;
    await banco.q(`update tarefa_instancia set deleted_at = now() where tarefa_def_id = $1 and data = $2`, [def, HOJE]);
    await tela.feita(BURGER, HOJE, { em: '2027-07-12T12:50:00Z' });
    graph.respostas = [{ temGente: false, pontos: [NAO, SIM, SIM, SIM] }];
    tela.passam(1);
    await tela.volta();
    const diferentes = (await tela.aba(quem.gerente)).fotos.filter((f: any) => f.situacao === 'diferente' && f.nome === 'Da Casa');
    const uma = diferentes.find((f: any) => f.dia === HOJE);
    const outra = diferentes.find((f: any) => f.dia !== HOJE);
    guardar('foto · diferente do gerente', await tela.gaveta(quem.gerente, uma.id));
    guardar('feito · leu errado', await certo(quem.gerente, uma.id, { porque: 'leu_errado' }));
    guardar('foto · fora da conta', await tela.gaveta(quem.gerente, uma.id));
    guardar('feito · o jeito mudou', await certo(quem.gerente, outra.id, { porque: 'mudou', id: randomUUID(), pontos: ['Molho por baixo', 'Queijo até a borda'], versao: 1 }));
  });

  it('como está a leitura: sem ligação, sem ter chegado, a que espera, a que não saiu e as fotos acabando', async () => {
    await comAsCertas();
    const { def } = daLoja.get(chave(banco.centro, 'bancada'))!;
    await banco.q(`update foto_certa set vale_desde = '2027-07-01T12:00:00Z' where tenant_id = $1`, [T]);
    const uma = await tela.feita(TAREFA.bancada, HOJE, { em: '2027-07-12T12:40:00Z' });
    expect(def).not.toBe(uma.def);
    graph.ligada = false;
    await tela.volta();
    const semLigacao = await tela.aba(quem.presidente);
    guardar('aba · sem o Graph', semLigacao);
    guardar('aba · sem o Graph, gerente', await tela.aba(quem.gerente));
    guardar('foto · esperando', await tela.gaveta(quem.presidente, semLigacao.fotos[0].id));
    Object.assign(graph, { ligada: true, sabe: false });
    tela.passam(61);
    await tela.volta();
    guardar('aba · a leitura não chegou', await tela.aba(quem.presidente));
    graph.sabe = true;
    graph.respostas = ['demora', 'demora', 'demora', 'demora'];
    for (const minutos of [61, 6, 31, 121]) {
      tela.passam(minutos);
      await tela.volta();
    }
    const naoSaiu = await tela.aba(quem.presidente);
    guardar('foto · sem leitura', await tela.gaveta(quem.presidente, naoSaiu.fotos[0].id));
    graph.franquia = { mes: '2027-07', usados: 330, total: 500 };
    await graph.guardarFranquia();
    guardar('aba · só prato e vitrine', await tela.aba(quem.presidente));
    graph.franquia = { mes: '2027-07', usados: 500, total: 500 };
    await graph.guardarFranquia();
    guardar('aba · as fotos acabaram', await tela.aba(quem.presidente));
  });

  it('os ajustes: quem muda, o que se grava e o outro presidente', async () => {
    guardar('ajustes · presidente', await ajustes(quem.presidente));
    guardar('ajustes · gerente', await ajustes(quem.gerente));
    const mudar = (o: object): Promise<any> => tela.porta.mudarAjustes(quem.presidente, { versao: 0, ...o }) as any;
    guardar('ajustes · salvos', await mudar({ quandoAcabando: 'parar' }));
    guardar('recusa · os ajustes mudaram', await recusa(() => mudar({ pedirOutra: false })));
    guardar('ajustes · só no resumo', await mudar({ avisarGerente: 'semana', versao: 1 }));
  });

  it('a foto repetida, na porta das tarefas: o que a tela da tarefa recebe', async () => {
    const def = await banco.tarefa(banco.centro, TAREFA.vitrine);
    await banco.certa(def, banco.centro);
    await banco.noDia(def, banco.centro, '2027-07-09', { fotos: ['x'], marcas: [{ foto: 'x', arquivo: impressao('doces'), imagem: null }] });
    const hoje = await banco.noDia(def, banco.centro, HOJE);
    const foto = midia.foto();
    const corpo = { estado: 'feita', fotos: [foto], marcas: [{ foto, arquivo: impressao('doces') }] };
    const r = await recusa(() => new TarefaInstanciaService(banco.db).concluir(T, hoje, corpo as any, quem.cozinheira.colaboradorId));
    guardar('recusa · foto repetida', r);
    expect(r.corpo.details.fotos).toEqual([foto]);
  });

  it('nomes compridos: o que mais aperta a tela', async () => {
    await banco.q(`update unidade set nome = $2 where id = $1`, [banco.centro.id, 'Loja da Avenida das Palmeiras, esquina com a praça da estação']);
    await comAsCertas();
    const { def, certa } = daLoja.get(chave(banco.centro, 'dacasa'))!;
    const pontos = ['Molho da casa espalhado até a borda do pão, sem pingar na embalagem de papelão', 'Queijo derretido por cima das duas carnes, sem ficar embaixo da salada e do tomate', 'Batata palito até a borda da caixinha, com o sachê de maionese do lado de fora dela'].map((p) => p.slice(0, 80));
    await banco.q(`update tarefa_def set titulo = $2 where id = $1`, [def, 'Foto do hambúrguer artesanal da casa, montado e na embalagem, antes de chamar o entregador']);
    await banco.q(`update foto_certa set nome = $2, pontos = $3, tarefa = $4 where id = $1`, [certa, 'Hambúrguer artesanal da casa com queijo, molho e batata', JSON.stringify(pontos), 'Foto do hambúrguer artesanal da casa, montado e na embalagem, antes de chamar o entregador']);
    await lida({ loja: banco.centro, m: 'dacasa', dia: HOJE, hora: '09:44', r: [NAO, NAO, NAO_DEU] });
    graph.franquia = { mes: '2027-07', usados: 12_345, total: 100_000 };
    await graph.guardarFranquia();
    const aba = await tela.aba(quem.presidente);
    guardar('aba · nomes compridos', aba);
    guardar('foto · nomes compridos', await tela.gaveta(quem.presidente, aba.fotos[0].id));
    guardar('tarefas · nomes compridos', await tarefas(quem.presidente, banco.centro));
    await mandar(quem.presidente, banco.centro, certa, { quando: 'agora', pontos: [0, 1, 2] });
    await tela.volta();
    guardar('cozinha · avisos compridos', await new AlertaKdsService(banco.db, new EventEmitter2()).pendentes(T, banco.centro.id));
  });
});
