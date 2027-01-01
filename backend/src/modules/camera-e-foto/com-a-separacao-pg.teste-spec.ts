import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { comCaminhoPorEmpresa } from '../../db/drizzle.module';
import { comEmpresaNoBanco, PoolComEmpresa } from '../../db/pool-com-empresa';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { AsFotos, NAO, NAO_DEU, PONTOS, SIM } from './as-fotos.teste-spec';
import { AGORA, BancoDaFoto, HOJE, impressao, onde, SO_O_RELOGIO, type QuemMexe } from './banco-da-foto.teste-spec';
import { CameraParaAvisarService } from './camera-para-avisar.service';
import { CameraPeloMisterService } from './camera-pelo-mister.service';
import { naLoja, OCaixa, RELATORIO } from './o-caixa.teste-spec';
import { FAROL_DO_TESTE, umaCamera } from './o-farol.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COM A SEPARAÇÃO POR EMPRESA LIGADA NO BANCO, TUDO IGUAL (não roda sozinho: quem o chama é a spec que já montou o banco da nuvem, onde as regras
// existem). A mesma história acontece em duas empresas, uma pela conexão de sempre e a outra como no ar: o pedido de quem está na tela vai pelo
// banco da empresa dele, e a rotina, que olha todas, pela de sempre. As respostas têm de ser as mesmas. Tudo inventado.

const NOME = 'camera_e_foto_separada';
const TABELAS = ['foto_certa', 'foto_conferida', 'foto_recado', 'caixa_caso', 'camera_foto_ajuste', 'caixa_recorte', 'caixa_recorte_ajuste', 'camera_leitura'] as const;
const APAGAR = [
  ...['caixa_recorte', 'caixa_recorte_ajuste', 'camera_leitura', 'dados_camera_placa', 'dados_camera_loja', 'integracao_token_loja'],
  ...['foto_recado', 'foto_conferida', 'foto_certa', 'caixa_caso', 'camera_foto_ajuste', 'graph_ligacao', 'alerta_kds', 'tarefa_instancia', 'tarefa_def', 'escala_alocacao', 'escala_regra', 'etiqueta'],
  ...['ciencia', 'documento_controlado', 'lancamento_caixa', 'comanda_item', 'comanda', 'caixa_sessao', 'equipamento', 'produto', 'contador', 'colaborador'],
];
const SABADO = '2027-07-10';
const BURGER = 'Foto do burger na passagem';
const VITRINE = 'Foto da vitrine de doces';

class BancoDaNuvemDaFoto extends BancoDaFoto {
  private daEmpresa!: PoolComEmpresa;
  constructor(private readonly url: string, private readonly separada: boolean) {
    super();
  }
  override async montar(): Promise<void> {
    const conexao = { connectionString: this.url, max: 4, application_name: NOME, options: '-c timezone=UTC' };
    this.pool = new Pool(conexao);
    this.daEmpresa = new PoolComEmpresa(conexao);
    this.db = comCaminhoPorEmpresa(drizzle(this.pool, { schema }) as any, drizzle(this.daEmpresa as any, { schema }) as any);
    this.auditoria = new AuditoriaService(this.db);
    await this.q(`insert into empresa (id, nome) values ($1, 'Burger da Praça')`, [this.T]);
    this.centro = await this.loja(this.T, 'Loja Centro');
    this.norte = await this.loja(this.T, 'Loja Norte');
  }
  override async desmontar(): Promise<void> {
    await this.esvaziar(APAGAR, [this.T]).catch(() => {});
    await this.daEmpresa?.end();
    await this.pool?.end();
  }
  /** O pedido de quem está na tela: no caminho separado, como o interceptor faz com o token. */
  pedido = async <R>(fn: () => Promise<R> | R): Promise<R> => (this.separada ? await comEmpresaNoBanco(this.T, async () => await fn()) : await fn());
}

/** Os ids viram a ordem em que aparecem: duas histórias iguais ficam com o mesmo texto. */
const semIds = (v: unknown): unknown => {
  const vistos = new Map<string, string>();
  const texto = JSON.stringify(v, (_, x) => (x === undefined ? null : x)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
    if (!vistos.has(id)) vistos.set(id, `id-${vistos.size + 1}`);
    return vistos.get(id)!;
  });
  return JSON.parse(texto);
};
/** O que a porta recusou, com o motivo e o que ela mandou junto. */
const recusa = async (p: Promise<unknown>): Promise<unknown> => p.then(() => 'não recusou', (e) => ({ status: e.getStatus(), ...e.getResponse() }));

export function provaDaCameraEFoto(url: () => string): void {
  describe('a câmera e a foto, com a separação por empresa ligada no banco', () => {
    const AMBIENTE = { PADRAO_POR_FOTO: '1', CAIXA_CONFERIDO: '1', SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64'), ...FAROL_DO_TESTE };
    const chaves = Object.fromEntries(Object.keys(AMBIENTE).map((k) => [k, process.env[k]]));
    let bancos: Record<'sempre' | 'separada', BancoDaNuvemDaFoto>;
    let quem: Record<'sempre' | 'separada', QuemMexe>;

    beforeAll(async () => {
      jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: AGORA });
      Object.assign(process.env, AMBIENTE);
      bancos = { sempre: new BancoDaNuvemDaFoto(url(), false), separada: new BancoDaNuvemDaFoto(url(), true) };
      for (const b of Object.values(bancos)) await b.montar();
      quem = { sempre: await bancos.sempre.quemMexe(), separada: await bancos.separada.quemMexe() };
    }, 60_000);
    afterAll(async () => {
      jest.useRealTimers();
      for (const [nome, valor] of Object.entries(chaves)) {
        if (valor === undefined) delete process.env[nome];
        else process.env[nome] = valor;
      }
      for (const b of Object.values(bancos ?? {})) await b.desmontar();
    });

    /** A foto certa, a que não bate, a escura, a repetida e tudo o que o gerente faz com elas. */
    async function asFotos(qual: 'sempre' | 'separada'): Promise<unknown[]> {
      const banco = bancos[qual];
      const { gerente, presidente, supervisora, cozinheira } = quem[qual];
      const tela = new AsFotos(banco);
      tela.ligar();
      const loja = { lojaId: banco.centro.id };
      const saida: unknown[] = [];
      const diz = async (fn: () => Promise<any>): Promise<any> => {
        const r = await banco.pedido(fn);
        saida.push(r);
        return r;
      };
      const porta = <T>(fn: () => unknown) => diz(async () => (await fn()) as T);

      const burger = await banco.tarefa(banco.centro, BURGER, { origem: 'avulsa', recorrencia_tipo: 'avulsa' });
      const vitrine = await banco.tarefa(banco.centro, VITRINE);
      const doNorte = await banco.tarefa(banco.norte, BURGER, { origem: 'avulsa', recorrencia_tipo: 'avulsa' });
      await porta(() => tela.porta.tarefas(gerente, onde(gerente), loja));
      const { certa } = await porta(() => tela.guardar(gerente, burger));
      const { certa: doces } = await porta(() => tela.guardar(gerente, vitrine, { nome: 'Doces', tipo: 'vitrine' }));
      await banco.q(`update foto_certa set vale_desde = '2027-07-01T12:00:00Z' where tenant_id = $1`, [banco.T]);
      await porta(() => tela.porta.copiar(presidente, null, certa.id, { ...loja, id: randomUUID(), paraLojaId: banco.norte.id, paraTarefaId: doNorte, versao: 0 }));

      // A mesma foto de sexta não fecha a de hoje; outra fecha.
      const tarefas = new TarefaInstanciaService(banco.db);
      const fechar = (id: string, foto: string, arquivo: string) =>
        tarefas.concluir(banco.T, id, { estado: 'feita', fotos: [foto], marcas: [{ foto, arquivo: impressao(arquivo) }] } as any, cozinheira.colaboradorId);
      await banco.noDia(vitrine, banco.centro, '2027-07-09', { fotos: ['x'], marcas: [{ foto: 'x', arquivo: impressao('doces'), imagem: null }], em: '2027-06-01T12:00:00Z' });
      const hoje = await banco.noDia(vitrine, banco.centro, HOJE);
      saida.push(await recusa(banco.pedido(() => fechar(hoje, tela.midia.foto(), 'doces'))));
      await banco.pedido(() => fechar(hoje, tela.midia.foto(), 'doces de agora'));
      await banco.q(`update tarefa_instancia set concluido_em = '2027-07-12T12:10:00Z' where id = $1`, [hoje]);
      saida.push(await banco.q('select estado, fotos_marcas from tarefa_instancia where id = $1', [hoje]));

      // A rotina olha todas as empresas: vai pela conexão de sempre, como no ar.
      await tela.feita(BURGER, HOJE, { em: '2027-07-12T12:00:00Z', por: cozinheira.colaboradorId });
      tela.graph.respostas = [{ temGente: false, pontos: [NAO, SIM, NAO] }, { temGente: false, pontos: [NAO_DEU, NAO_DEU, NAO_DEU] }];
      saida.push(await tela.volta());
      const { fotos } = await diz(() => tela.aba(gerente));
      expect(fotos.map((f: any) => f.situacao).sort()).toEqual(['diferente', 'escura']);
      const [diferente, escura] = ['diferente', 'escura'].map((s) => fotos.find((f: any) => f.situacao === s).id);
      await diz(() => tela.gaveta(gerente, diferente));

      await porta(() => tela.porta.mandar(gerente, onde(gerente), certa.id, { ...loja, id: randomUUID(), quando: 'agora', pontos: [0, 2] }));
      await banco.noTurno(supervisora.colaboradorId, banco.centro, HOJE);
      await porta(() => tela.porta.outra(gerente, onde(gerente), escura, loja));
      saida.push(await tela.volta());
      saida.push(await banco.q('select tipo, titulo, detalhe, fica, ref, entregar_na_loja from alerta_kds where tenant_id = $1', [banco.T]));
      saida.push(await banco.q(`select d.titulo, i.estado, i.colaborador_resolvido_id as dono from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id where i.tenant_id = $1 and d.recorrencia_config is not null`, [banco.T]));

      const novos = { ...loja, porque: 'mudou', id: randomUUID(), pontos: PONTOS.slice(0, 2), versao: 1 };
      await porta(() => tela.porta.certo(gerente, onde(gerente), diferente, novos));
      await porta(() => tela.porta.tirar(gerente, onde(gerente), doces.id, loja));
      const antes = (await porta(() => tela.porta.lerAjustes(presidente, {}))) as any;
      await porta(() => tela.porta.mudarAjustes(presidente, { versao: antes.versao, pedirOutra: !antes.pedirOutra }));
      // O mesmo prato nas duas lojas sai na ordem das lojas, e não pelo id, que é outro a cada versão.
      const { certas } = await diz(() => tela.aba(presidente));
      expect(certas.map((c: any) => c.loja)).toEqual(['Loja Centro', 'Loja Norte']);
      saida.push(await banco.trilha('foto_'));
      return saida;
    }

    /** Ligar pela tela, o turno de sábado que foge do comum, dizer o que explica e falar com a equipe. */
    async function oCaixa(qual: 'sempre' | 'separada'): Promise<unknown[]> {
      const banco = bancos[qual];
      const { presidente } = quem[qual];
      const tela = new OCaixa(banco);
      tela.limpar();
      tela.noCaixa = quem[qual].cozinheira.colaboradorId;
      const saida: unknown[] = [];
      const diz = async (fn: () => unknown): Promise<any> => {
        const r = await banco.pedido(async () => (await fn()) as any);
        saida.push(r);
        return r;
      };

      let a = await diz(() => tela.ajustes(presidente));
      a = await diz(() => tela.porta.ciencia(presidente, { id: randomUUID(), versao: a.versao, texto: a.aviso.texto }));
      for (const u of tela.aEquipe(quem[qual])) await tela.leu(u, a.documentoId, 1, banco.T);
      a = await diz(() => tela.porta.impacto(presidente, RELATORIO as any, {}));
      a = await diz(() => tela.porta.mudarAjustes(presidente, { versao: a.versao, ligado: true }));
      expect(a).toMatchObject({ ligado: true, faltam: 0 });
      await banco.q('update camera_foto_ajuste set caixa_ligado_em = $2 where tenant_id = $1', [banco.T, naLoja('2027-07-01', '00:00')]);

      const turno = await tela.turno(banco.centro, await tela.terminal(banco.centro, 'Caixa 2'), SABADO);
      await tela.historia(turno, [1, 1, 1, 1]);
      for (const [i, hora] of ['23:04', '23:11', '23:19', '23:46'].entries()) await tela.semMotivo(turno, hora, { itens: [{ nome: `Prato ${i}`, preco: 12.5 }], numero: 212 + i });
      saida.push(await tela.volta());
      const { casos } = await diz(() => tela.aba(presidente));
      expect(casos).toHaveLength(1);
      const c = await diz(() => tela.caso(presidente, casos[0].id));
      // O recorte: falta a placa e o Farol; com os dois, pede, espera, vê e abre. Outra linha fica para a rotina, e a cópia de lá também.
      saida.push(await recusa(banco.pedido(() => tela.pedir(presidente, c.id, c.faltam[1].id))));
      await tela.placa(banco.centro, 'caixa', banco.T);
      await tela.respondeu(banco.centro, 30, banco.T);
      await tela.ligadaAoFarol(banco.centro, { escopos: ['producao.ler'] }, banco.T);
      await diz(() => tela.pedir(presidente, c.id, c.faltam[1].id));
      const veio = await diz(() => tela.recorte(presidente, c.id, c.faltam[1].id));
      expect(veio).toMatchObject({ situacao: 'pronto', gravador: { das: '23:17', ate: '23:19' } });
      saida.push((await banco.pedido(() => tela.imagem(presidente, c.id, c.faltam[1].id))).bytes.length);
      await diz(() => tela.pedir(presidente, c.id, c.faltam[2].id));
      saida.push(await tela.doRecorte.umaBusca(banco.T));
      tela.farol.cameras = [umaCamera({ id: 'balcao' }), umaCamera({ id: 'salao', nome: 'Salão', canal: 1, caixas: [], imagem: 'sem', sem_imagem_desde: '2027-07-11T04:00:00.000Z' })];
      await diz(() => tela.asCameras(presidente, banco.centro.id));
      const doGerente = await diz(() => tela.asCameras(quem[qual].gerente));
      expect(doGerente.cameras.map((x: any) => x.situacao)).toEqual(['parada', 'relogio']);
      const ajuste = await banco.pedido(() => tela.ajustes(presidente));
      await diz(() => tela.porta.mudarAjustes(presidente, { versao: ajuste.versao, guardaRecorteDias: 15 }));
      saida.push((await tela.osRecortes(banco.T)).map(({ conteudo: _cifrado, ...r }) => r));
      expect(tela.farol.foraDoContrato).toEqual([]);

      const explicado = await diz(() => tela.explicar(presidente, c, [c.faltam[0].id]));
      await diz(() => tela.conversa(presidente, explicado, 'acompanha', { texto: 'Combinei de olhar juntos' }));
      saida.push(await recusa(banco.pedido(() => tela.explicar(presidente, c, [c.faltam[1].id]))));
      await diz(() => tela.aba(presidente));
      saida.push(await tela.gravados(), await banco.trilha('caixa_'));
      // O prazo, pela rotina que olha todas: acompanhando, o caso está aberto e nada sai; no dia em que ele fecha, os dois saem.
      tela.em(naLoja('2027-08-11', '23:50'));
      const acompanhando = await tela.doRecorte.umaLimpeza(banco.T);
      expect(acompanhando).toEqual({ apagados: 0, falharam: 0 });
      saida.push(acompanhando);
      tela.em(naLoja('2027-08-12', '00:01'));
      const limpou = await tela.doRecorte.umaLimpeza(banco.T);
      expect(limpou).toEqual({ apagados: 2, falharam: 0 });
      saida.push(limpou, await tela.osRecortes(banco.T));
      // Um de volta, para a prova de quem vê o quê.
      tela.em(AGORA.toISOString());
      await diz(() => tela.pedir(presidente, c.id, c.faltam[1].id));
      return saida;
    }

    it.each([['as fotos', asFotos], ['o caixa', oCaixa]])('%s: a mesma história dá as mesmas respostas', async (_, historia) => {
      const deSempre = await historia('sempre');
      expect(semIds(await historia('separada'))).toEqual(semIds(deSempre));
    });

    /** A conversa usa os serviços das duas telas, como a porta de cada uma os recebe. */
    function peloMister(banco: BancoDaNuvemDaFoto) {
      const [fotos, caixa] = [new AsFotos(banco), new OCaixa(banco)];
      fotos.ligar();
      fotos.limpar();
      caixa.limpar();
      const [daFoto, doCaixa] = [fotos.porta as any, caixa.porta as any];
      return { fotos, caixa, peca: new CameraPeloMisterService(banco.db, fotos.relogio, daFoto.fotos, daFoto.certas, doCaixa.caixa, caixa.doFarol, new PedidoManutencaoService(banco.db, new EventEmitter2(), banco.auditoria), caixa.recortes) };
    }

    it('pelo Mister, depois das duas histórias: o que se lê, se propõe, se faz e se avisa também é o mesmo', async () => {
      const conversa = async (qual: 'sempre' | 'separada') => {
        const banco = bancos[qual];
        const { presidente, gerente, cozinheira } = quem[qual];
        const { fotos, caixa, peca } = peloMister(banco);
        // Mais uma foto que não deu para ver (já com a certa nova), e mais um turno que foge do comum: é o que se avisa.
        fotos.passam(30);
        await fotos.feita(BURGER, HOJE, { em: '2027-07-12T13:20:00Z', por: cozinheira.colaboradorId });
        fotos.graph.respostas = [{ temGente: false, pontos: [NAO_DEU, NAO_DEU] }];
        expect(await fotos.volta()).toMatchObject({ lidas: 1 });
        caixa.noCaixa = cozinheira.colaboradorId;
        await banco.q(`update produto set codigo = codigo || '-antes' where tenant_id = $1`, [banco.T]);
        const turno = await caixa.turno(banco.centro, await caixa.terminal(banco.centro, 'Caixa 3'), SABADO);
        await caixa.historia(turno, [1, 1, 1, 1]);
        for (const hora of ['22:04', '22:11', '22:19', '22:46']) await caixa.semMotivo(turno, hora);
        expect(await caixa.volta()).toMatchObject({ novos: 1 });

        const le = (u: typeof gerente, assuntoDaConferencia: string) => banco.pedido(() => peca.consultar(u, onde(u), { assuntoDaConferencia }, { valores: true }));
        const propoe = async (u: typeof gerente, acao: string, naConferencia: Record<string, unknown>) => {
          const pronto: any = await banco.pedido(() => peca.preparar(u, onde(u), acao, { naConferencia }, { valores: true }));
          expect(pronto).not.toHaveProperty('erro');
          return { pronto, feito: await banco.pedido(() => peca.fazer(u, acao, pronto, `${banco.T}:${acao}`)) };
        };
        // A leitura dos avisos olha todas as empresas: vai pela conexão de sempre, e cada aviso fica com a empresa dele.
        const avisos = (await new CameraParaAvisarService(banco.db, fotos.relogio, caixa.doFarol).ler([banco.T], AGORA))!.empresas;
        expect(avisos.flatMap((e) => e.avisos.map((a) => a.tipo)).sort()).toEqual(['caixa_fora_do_comum', 'foto_outra']);
        return {
          avisos,
          lidos: [await le(presidente, 'fotos'), await le(gerente, 'fotos'), await le(presidente, 'caixa'), await le(presidente, 'ligar'), await le(gerente, 'caixa')],
          outra: await propoe(gerente, 'foto_outra_pedir', { qualFoto: 'burger' }),
          certa: await propoe(gerente, 'foto_certa_mandar', { qualFoto: 'burger', quando: 'agora' }),
          caixa: await propoe(presidente, 'caixa_explicar', { caixa: 'Caixa 3', horas: ['22:04'], motivo: 'desistiu' }),
          depois: [await le(gerente, 'fotos'), await le(presidente, 'caixa')],
          semNome: (await banco.pedido(() => peca.turnosSemNome(presidente))).length,
        };
      };
      const deSempre = await conversa('sempre');
      expect(semIds(await conversa('separada'))).toEqual(semIds(deSempre));
      expect([deSempre.semNome, deSempre.outra.feito.feito, deSempre.certa.feito.feito, deSempre.caixa.feito.feito]).toEqual([2, true, true, true]);
      // No banco de cá, quem é de lá não lê nem um turno.
      expect(await bancos.separada.pedido(() => peloMister(bancos.separada).peca.turnosSemNome(quem.sempre.presidente))).toEqual([]);
    });

    it('o pedido foi mesmo pelo banco da empresa, que não mostra nem deixa mudar linha de outra', async () => {
      const { sempre, separada } = bancos;
      const [quemPediu] = (await separada.pedido(async () => separada.db.execute(sql`select current_user::text as papel`))).rows;
      expect(quemPediu).toEqual({ papel: 'regem_rls' });
      for (const t of TABELAS) {
        const nela = async () => (await separada.db.execute(sql.raw(`select distinct tenant_id::text as t from ${t}`))).rows.map((l: any) => l.t);
        // Sem filtro nenhum: a conexão de sempre vê as duas, e a do pedido, só a dela.
        expect([t, await nela()]).toEqual([t, expect.arrayContaining([sempre.T, separada.T])]);
        expect([t, await separada.pedido(nela)]).toEqual([t, [separada.T]]);
        const mexeu = await separada.pedido(async () => separada.db.execute(sql.raw(`update ${t} set tenant_id = tenant_id where tenant_id = '${sempre.T}'`)));
        expect([t, mexeu.rowCount]).toEqual([t, 0]);
      }
    });

    it('a foto e o caso da outra empresa não abrem, nem com quem é de lá no banco de cá', async () => {
      const { sempre, separada } = bancos;
      const fotos = new AsFotos(separada);
      const caixa = new OCaixa(separada);
      fotos.ligar();
      caixa.limpar();
      const [{ id: foto }] = await sempre.q('select id::text as id from foto_conferida where tenant_id = $1 limit 1', [sempre.T]);
      const [{ id: caso }] = await sempre.q('select id::text as id from caixa_caso where tenant_id = $1 limit 1', [sempre.T]);
      const daFoto = (p: any, lojaId: string) => recusa(separada.pedido(async () => fotos.porta.uma(p, null, foto, { lojaId })));
      const doCaso = (p: any) => recusa(separada.pedido(async () => caixa.caso(p, caso)));
      const { presidente } = quem.separada;
      expect(await daFoto(presidente, separada.centro.id)).toMatchObject({ status: 404 });
      expect(await daFoto(presidente, sempre.centro.id)).toMatchObject({ status: 404 });
      expect(await doCaso(presidente)).toMatchObject({ status: 404, code: 'CASO_NAO_ENCONTRADO' });
      // Quem é de lá, no banco de cá, não tem loja nenhuma.
      expect(await daFoto(quem.sempre.presidente, sempre.centro.id)).toMatchObject({ status: 403, code: 'SEM_LOJA' });
      expect(await doCaso(quem.sempre.presidente)).toMatchObject({ status: 403, code: 'SEM_LOJA' });
    });
  });
}
