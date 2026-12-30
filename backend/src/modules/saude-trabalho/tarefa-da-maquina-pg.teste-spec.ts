import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { DashboardService } from '../dashboard/dashboard.service';
import { FuncaoService } from '../funcao/funcao.service';
import { SetorService } from '../setor/setor.service';
import { TarefaDefService } from '../tarefa/tarefa-def.service';
import { TarefaInstanciaController } from '../tarefa/tarefa-instancia.controller';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { UnidadeService } from '../unidade/unidade.service';
import type { BancoDaSaude, LojaDoTeste } from './banco-da-saude.teste-spec';
import { item } from './loja-pg.teste-spec';
import { SaudeLojaService } from './saude-loja.service';
import { cobreAHora, comOTreino, treinoDaTarefa } from './tarefa-da-maquina';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TAREFA DA MÁQUINA (SST-8), pelas portas de Tarefas: não cai para quem não tem o treino, diz quem pode e está no turno, e nunca some.

const HOJE = '2027-02-23';
export const MOER = 'Moer a carne no moedor';

let siglas = 0;
/** A Escala e as Tarefas do dia, pelos serviços delas. */
export function asTarefasDoDia(banco: BancoDaSaude) {
  const { q, T } = banco;
  const tarefas = () => new TarefaInstanciaService(banco.db);
  /** A pessoa num turno do dia, com a hora dela, como a Escala guarda. */
  const noTurno = async (quem: string, loja: LojaDoTeste, de: string, ate: string, o: Record<string, unknown> = {}) => {
    const [{ t, funcao }] = await q(`select tenant_id::text as t, funcao_id::text as funcao from colaborador where id = $1`, [quem]);
    const etiqueta_id = await banco.novo('etiqueta', { tenant_id: t, unidade_id: loja.id, setor_id: loja.setor, funcao_id: funcao, sigla: 'MQ', contador: ++siglas });
    return banco.novo('escala_alocacao', {
      tenant_id: t, unidade_id: loja.id, data: HOJE, turno_id: loja.turno, etiqueta_id, colaborador_id: quem, hora_inicio_override: de, hora_fim_override: ate, ...o,
    });
  };
  /** Como a tela faz: a definição e, depois, a tarefa do dia. */
  const nova = async (loja: LojaDoTeste, titulo: string, quem: string | null, horario: string | null = null, funcao = 'Cozinheiro'): Promise<any> => {
    const funcaoId = await banco.funcao(T, funcao);
    const def = await new TarefaDefService(banco.db).create(T, { unidadeId: loja.id, titulo, funcaoId, ...(horario ? { horario } : {}) } as any, { id: null, nivel: 'gerente' });
    return tarefas().instanciar(T, { tarefaDefId: def.id, data: HOJE, ...(quem ? { colaboradorResolvidoId: quem } : {}) });
  };
  const gravada = async (id: string) => (await q(`select colaborador_resolvido_id::text as dono, estado, deleted_at from tarefa_instancia where id = $1`, [id]))[0];
  return { tarefas, noTurno, nova, gravada };
}

export function provaDaTarefaDaMaquina(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const { tarefas, noTurno, nova, gravada } = asTarefasDoDia(banco);
  const nomes = (l: Array<{ nome: string }>) => l.map((x) => x.nome);
  const naLista = async (id: string) => (await tarefas().listaDeQuemDistribui(T, HOJE)).find((x) => x.id === id) as any;
  const recusaDaEdicao = async (p: Promise<unknown>): Promise<any> => p.then(() => { throw new Error('gravou'); }, (e) => ({ status: e.getStatus?.(), ...(e.getResponse?.() ?? { message: e.message }) }));

  /** O mesmo pedido com a variável de outro jeito: a peça desligada, ou o servidor da loja. */
  const com = async <R>(variavel: string, valor: string, fazer: () => Promise<R>): Promise<R> => {
    const antes = process.env[variavel];
    process.env[variavel] = valor;
    try {
      return await fazer();
    } finally {
      if (antes === undefined) delete process.env[variavel];
      else process.env[variavel] = antes;
    }
  };

  describe('a tarefa da máquina e o treino', () => {
    it('quem não tem o treino não recebe: ela nasce sem dono, com o motivo e quem pode', async () => {
      const { gente } = await banco.lojasDoDesenho();
      await noTurno(gente.teo, banco.centro, '10:00', '18:00');
      await noTurno(gente.ana, banco.centro, '10:00', '18:00');
      await noTurno(gente.rafael, banco.centro, '10:00', '18:00', { presenca: 'falta_injustificada' });
      const r = await nova(banco.centro, MOER, gente.teo);
      expect(r.treino).toEqual({
        maquina: 'moedor', porque: 'Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana.',
        treinaram: [{ id: gente.ana, nome: 'Ana' }, { id: gente.rafael, nome: 'Rafael' }], quem: [{ id: gente.ana, nome: 'Ana' }],
      });
      expect([r.colaboradorResolvidoId, await gravada(r.id)]).toEqual([null, { dono: null, estado: 'pendente', deleted_at: null }]);
      // Quem escolhe é uma pessoa: passar para a Ana grava, e a lista para de avisar.
      await tarefas().editar(T, r.id, { colaboradorResolvidoId: gente.ana }, 'gerente');
      expect([(await gravada(r.id)).dono, (await naLista(r.id)).treino]).toEqual([gente.ana, undefined]);
    });

    it('quem tem o treino recebe na hora, e o treino que ela fizer hoje já vale', async () => {
      const { gente } = await banco.lojasDoDesenho();
      const daAna = await nova(banco.centro, MOER, gente.ana);
      expect([daAna.colaboradorResolvidoId, 'treino' in daAna]).toEqual([gente.ana, false]);
      await banco.treino(gente.teo, { treino: 'moedor', dia: HOJE });
      expect((await nova(banco.centro, MOER, gente.teo)).colaboradorResolvidoId).toBe(gente.teo);
      // Ter o treino do moedor não é ter o da serra fita.
      expect((await nova(banco.centro, 'Serra de fita: cortar a costela', gente.teo)).treino.porque).toBe('Téo não tem o treino da serra fita. Ninguém da loja tem esse treino.');
    });

    it('com a hora da tarefa, só quem está no turno naquela hora; o turno da noite passa da meia-noite', async () => {
      const { gente } = await banco.lojasDoDesenho();
      await noTurno(gente.ana, banco.centro, '10:00', '18:00');
      await noTurno(gente.rafael, banco.centro, '18:00', '02:00');
      const quem = async (hora: string) => nomes((await nova(banco.centro, MOER, null, hora)).treino.quem);
      expect([await quem('10:00'), await quem('17:59'), await quem('18:00'), await quem('01:30'), await quem('02:00')]).toEqual([['Ana'], ['Ana'], ['Rafael'], ['Rafael'], []]);
      expect((await nova(banco.centro, MOER, null, '03:00')).treino.porque).toBe('Ana e Rafael têm o treino do moedor e não estão no turno.');
      expect((await nova(banco.centro, MOER, null)).treino.porque).toBe('Quem tem o treino do moedor e está no turno: Ana e Rafael.');
      expect([cobreAHora({ de: '08:00', ate: '08:00' }, '03:00'), cobreAHora({ de: '08:00', ate: '12:00' }, '12:00')]).toEqual([true, false]);
    });

    it('ninguém treinado: ela fica sem dono, com o motivo, e não some da lista', async () => {
      const { gente } = await banco.lojasDoDesenho();
      const r = await nova(banco.norte, MOER, gente.diego, '19:00');
      expect(r.treino).toEqual({ maquina: 'moedor', porque: 'Diego não tem o treino do moedor. Ninguém da loja tem esse treino.', treinaram: [], quem: [] });
      expect((await naLista(r.id)).treino.porque).toBe('Ninguém da loja tem o treino do moedor.');
      // A Ana é da outra loja, e hoje está escalada nesta.
      await noTurno(gente.ana, banco.norte, '18:00', '23:00');
      expect((await naLista(r.id)).treino).toMatchObject({ porque: 'Quem tem o treino do moedor e está no turno: Ana.', quem: [{ id: gente.ana, nome: 'Ana' }] });
    });

    it('o treino que passou da data não vale, e quem está fora da lista da saúde e segurança também não recebe', async () => {
      const { gente, gerente } = await banco.lojasDoDesenho();
      await banco.treino(gente.bia, { treino: 'moedor', dia: '2026-02-10' });
      expect((await nova(banco.centro, MOER, gente.bia)).treino).toMatchObject({
        porque: 'Bia fez o treino do moedor em 10/02/2026, e ele valeu até 10/02/2027. Ana e Rafael têm o treino e não estão no turno.', quem: [],
      });
      expect((await nova(banco.centro, MOER, gerente.colaboradorId!)).treino.porque).toBe(
        'Gil Gerente não está em Pessoas › Saúde e segurança, onde o treino do moedor fica anotado. Ana e Rafael têm o treino e não estão no turno.',
      );
      // No ajuste "só quando a máquina mudar", o de 2026 continua valendo.
      await banco.novo('sst_ajuste', { tenant_id: T, maquinas: 'quando_mudar' });
      expect((await nova(banco.centro, MOER, gente.bia)).colaboradorResolvidoId).toBe(gente.bia);
    });

    it('nada muda no que não é da máquina, com o ajuste desligado, sem a peça ligada e no servidor da loja', async () => {
      const { gente } = await banco.lojasDoDesenho();
      const vai = async (titulo = MOER) => {
        const r = await nova(banco.centro, titulo, gente.teo);
        return r.colaboradorResolvidoId === gente.teo && !('treino' in r) && !(await naLista(r.id)).treino;
      };
      expect([await vai('Encher o moedor de pimenta'), await vai('Limpar a chapa')]).toEqual([true, true]);
      expect([await com('SAUDE_E_SEGURANCA', '0', vai), await com('EDGE_MODE', 'true', vai), await vai()]).toEqual([true, true, false]);
      await banco.novo('sst_ajuste', { tenant_id: T, maquina_so_treinado: false });
      expect(await vai()).toBe(true);
    });

    it('mudar para quem não tem o treino recusa antes de gravar; mudar a hora de uma que já era dele passa', async () => {
      const { gente } = await banco.lojasDoDesenho();
      await noTurno(gente.ana, banco.centro, '10:00', '18:00');
      const daAna = await nova(banco.centro, MOER, gente.ana, '10:20');
      const r = await recusaDaEdicao(tarefas().editar(T, daAna.id, { colaboradorResolvidoId: gente.teo, horario: '11:00', titulo: 'Moer a carne do almoço no moedor' }, 'gerente'));
      expect(r).toMatchObject({
        status: 409, code: 'SEM_TREINO', message: 'Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana. Nada mudou na tarefa.', details: { treino: { quem: [{ id: gente.ana, nome: 'Ana' }] } },
      });
      const [def] = await q(`select d.titulo, d.horario::text as horario from tarefa_def d join tarefa_instancia i on i.tarefa_def_id = d.id where i.id = $1`, [daAna.id]);
      expect([(await gravada(daAna.id)).dono, def]).toEqual([gente.ana, { titulo: MOER, horario: '10:20:00' }]);

      // A tarefa que já estava com o Téo (criada no servidor da loja): a hora muda, e o título que passa a falar da máquina recusa.
      const antiga = await nova(banco.centro, 'Preparar a carne', gente.teo);
      expect((await recusaDaEdicao(tarefas().editar(T, antiga.id, { titulo: MOER }, 'gerente'))).code).toBe('SEM_TREINO');
      await q(`update tarefa_def set titulo = $2 where id = $1`, [antiga.tarefaDefId, MOER]);
      expect(await tarefas().editar(T, antiga.id, { titulo: MOER, horario: '12:00', colaboradorResolvidoId: gente.teo }, 'gerente')).toEqual({ ok: true });
      expect((await naLista(antiga.id)).treino.porque).toBe('Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana.');
      // Tirar a pessoa sempre passa.
      expect(await tarefas().editar(T, antiga.id, { colaboradorResolvidoId: null }, 'gerente')).toEqual({ ok: true });
    });

    it('a lista de quem distribui diz por que a tarefa está sem dono; a de quem executa, a feita e a de outro assunto saem como sempre', async () => {
      const { gente, gerente } = await banco.lojasDoDesenho();
      const r = await nova(banco.centro, MOER, null);
      const feita = await nova(banco.centro, MOER, null);
      await tarefas().concluir(T, feita.id, { estado: 'feita' } as any, gente.teo);
      const controle = new TarefaInstanciaController(tarefas(), banco.auditoria, { ativo: async () => true } as any);
      const dela = async (u: AuthUser) => (await controle.findAll(u, HOJE)).filter((x) => x.titulo === MOER).map((x: any) => [x.id === r.id ? 'aberta' : 'feita', x.treino?.maquina ?? null]).sort();
      expect(await dela(gerente)).toEqual([['aberta', 'moedor'], ['feita', null]]);
      expect(await dela({ ...gerente, categoria: 'execucao' } as AuthUser)).toEqual([['aberta', null], ['feita', null]]);
      // Dar como feita não para: quem a fez sem o treino aparece em "As máquinas".
      const loja = await new SaudeLojaService(banco.db).ver(gerente, banco.centro.id, { loja: banco.centro.id });
      expect(item(loja, 'maquina:moedor').sub).toBe('Téo usou hoje, sem o treino');
    });

    it('as respostas que o roteiro da tela usa, com a peça e sem ela', async () => {
      const guardar = respostasDoRoteiro('tarefa-da-maquina-respostas.json');
      const { gente } = await banco.lojasDoDesenho();
      const { centro, norte, db, auditoria } = banco;
      await noTurno(gente.teo, centro, '10:00', '23:00');
      await noTurno(gente.ana, centro, '10:00', '23:00');
      const chapeiro = await banco.funcao(T, 'Chapeiro');
      const daChapa = (titulo: string, quem: string | null) => nova(centro, titulo, quem, null, 'Chapeiro');
      const lista = () => tarefas().listaDeQuemDistribui(T, HOJE);

      guardar('unidades', await new UnidadeService(db, auditoria).findAll(T));
      guardar('setores', await new SetorService(db, auditoria).findAll(T));
      guardar('funcoes', await new FuncaoService(db, auditoria).findAll(T));
      guardar('responsaveis', await tarefas().responsaveis(T, HOJE, chapeiro));
      guardar('foto', await tarefas().politicaFoto(T));
      guardar('definida', await new TarefaDefService(db).create(T, { unidadeId: centro.id, titulo: MOER, funcaoId: chapeiro, origem: 'avulsa' } as any, { id: null, nivel: 'gerente' }));

      const semDono = await daChapa(MOER, gente.teo);
      guardar('criada · sem dono', semDono);
      const semNinguem = await daChapa('Cortar a costela na serra de fita', gente.teo);
      guardar('criada · ninguém tem o treino', semNinguem);
      guardar('criada · com quem tem o treino', await daChapa('Moer a carne do almoço no moedor', gente.ana));
      guardar('criada · outra tarefa', await daChapa('Limpar a chapa', gente.teo));
      // Criada no servidor da loja, sem a conferência: o Téo ficou com ela.
      const comOTeo = await com('EDGE_MODE', 'true', () => daChapa('Moer a carne do jantar no moedor', gente.teo));
      const lida = await lista();
      guardar('lista', lida);
      expect(lida.map((x: any) => [x.titulo, x.colaboradorNome, x.treino?.porque ?? null]).sort()).toEqual([
        ['Cortar a costela na serra de fita', null, 'Ninguém da loja tem o treino da serra fita.'],
        ['Foto da saída livre e do extintor', 'Marina', null],
        ['Limpar a chapa', 'Téo', null],
        ['Moer a carne do almoço no moedor', 'Ana', null],
        ['Moer a carne do jantar no moedor', 'Téo', 'Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana.'],
        [MOER, null, 'Quem tem o treino do moedor e está no turno: Ana.'],
      ]);

      // Sem a peça ligada, a mesma lista e a mesma criação, sem o campo.
      const semAPeca = { lista: await com('SAUDE_E_SEGURANCA', '0', lista), criada: await com('SAUDE_E_SEGURANCA', '0', () => daChapa(MOER, gente.teo)) };
      expect([JSON.stringify(semAPeca).includes('"treino"'), semAPeca.criada.colaboradorResolvidoId, semAPeca.lista.length]).toEqual([false, gente.teo, 6]);
      guardar('sem a peça · lista', semAPeca.lista);
      guardar('sem a peça · criada', semAPeca.criada);
      await q(`update tarefa_instancia set deleted_at = now() where id = $1`, [semAPeca.criada.id]);

      // O que a tela manda ao salvar a edição, com o Téo escolhido, e o "Passar para Ana".
      const edicao = { titulo: MOER, horario: null, horarioFim: null, prioridade: null, setorId: null, funcaoId: chapeiro, colaboradorResolvidoId: gente.teo } as any;
      const { status, ...corpo } = await recusaDaEdicao(tarefas().editar(T, semDono.id, edicao, 'gerente'));
      guardar('recusa · sem o treino', { status, corpo });
      const daNorte = await nova(norte, MOER, null);
      const { status: outro, ...semSaida } = await recusaDaEdicao(tarefas().editar(T, daNorte.id, { colaboradorResolvidoId: gente.diego }, 'gerente'));
      guardar('recusa · ninguém tem o treino', { status: outro, corpo: semSaida });
      await q(`update tarefa_instancia set deleted_at = now() where id = $1`, [daNorte.id]);
      guardar('passada', await tarefas().editar(T, semDono.id, { colaboradorResolvidoId: gente.ana }, 'gerente'));
      await tarefas().editar(T, comOTeo.id, { colaboradorResolvidoId: gente.ana }, 'gerente');
      guardar('lista · passadas', await lista());

      await noTurno(gente.rafael, centro, '10:00', '23:00');
      const comDuas = await daChapa(MOER, gente.teo);
      expect(nomes(comDuas.treino.quem)).toEqual(['Ana', 'Rafael']);
      guardar('criada · duas pessoas no turno', comDuas);

      const painel = new DashboardService(db);
      guardar('painel', await painel.resumo(T, HOJE, true, centro.id));
      guardar('painel · linha do tempo', await painel.timeline(T, HOJE, centro.id));
    });

    it('a leitura que falha não derruba a lista do dia, e nada de outra empresa aparece', async () => {
      const { gente } = await banco.lojasDoDesenho();
      const r = await nova(banco.centro, MOER, null);
      const lista = await tarefas().findAll(T, HOJE);
      const semBanco = { execute: async () => { throw new Error('sem banco'); } } as any;
      expect(await comOTreino(semBanco, T, lista)).toEqual(lista);
      expect(lista.some((x) => x.id === r.id)).toBe(true);
      const daVizinha = await treinoDaTarefa(banco.db, T2, { lojaId: banco.centro.id, titulo: MOER, dia: HOJE, horario: null, donoId: gente.ana });
      expect(daVizinha).toEqual({
        maquina: 'moedor', porque: 'Quem foi escolhido não está em Pessoas › Saúde e segurança, onde o treino do moedor fica anotado. Ninguém da loja tem esse treino.', treinaram: [], quem: [],
      });
    });
  });
}
