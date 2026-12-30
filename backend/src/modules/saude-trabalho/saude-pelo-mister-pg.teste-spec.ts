import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { servicoDaEquipe, servicosDoAcidente } from './acidente-pg.teste-spec';
import { recusou, type BancoDaSaude, type LojaDoTeste } from './banco-da-saude.teste-spec';
import { HOJE_DO_DESENHO } from './equipe-do-desenho.teste-spec';
import { fotoDe } from './loja-gravar-pg.teste-spec';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { SaudeLojaService } from './saude-loja.service';
import { SaudePeloMisterService, type AbrirDitado, type AnotarDitado, type NaConversa, type PassarDitado, type Pronto } from './saude-pelo-mister.service';
import { SaudeTrabalhoClinicaService } from './saude-trabalho-clinica.service';
import { DIZ_QUEM_ESTA_APTO, naoCabeNaFicha } from './so-datas';
import { asTarefasDoDia, MOER } from './tarefa-da-maquina-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SAÚDE E SEGURANÇA PELA CONVERSA COM O MISTER, contra o Postgres: o que ele lê é o que a tela daquela pessoa mostra, e o que ele grava passa pelos
// serviços da tela, com as recusas dela. O que a IA manda errado tem a prova dele, sem banco, em `ditado-do-acidente.spec.ts`.

const NOITE = new Date(`${CASO_DO_DESENHO.dia}T22:31:00-03:00`);
/** O que o gerente disse no desenho, da fala mais nova para a mais antiga. */
const FALAS = ['21:40, tirando o cesto da fritadeira nova. o téo viu. levei ela na upa', 'a bia queimou a mão na fritadeira'];
/** O que a IA manda, com o lado da mão que ninguém disse. */
const DITADO = { quem: 'Bia', dia: '', hora: '21:40', fazia: 'Tirando o cesto da fritadeira nova', onde: '', viu: 'Téo', atendida: 'sim', atendidaOnde: 'na UPA', atendidaHora: '', parte: 'mao_direita', equipamento: '' };
const aqui = (rota: string): string => `https://app.exemplo${rota}`;
const daFicha = (id: string): string => aqui(`/saude-trabalho?parte=acidentes&caso=${id}`);

export function provaDaConversa(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const { acidentes, contador, depois } = servicosDoAcidente(banco);
  const mister = () => new SaudePeloMisterService(banco.db, servicoDaEquipe(banco), new SaudeLojaService(banco.db), acidentes(), new SaudeTrabalhoClinicaService(banco.db, banco.auditoria));
  const { noTurno, nova, gravada, tarefas } = asTarefasDoDia(banco);

  const pergunta = (assunto: 'equipe' | 'loja' | 'acidentes' | 'maquina' | 'canal', quem = '', item: any = null) => ({ assunto, quem, item });
  const erro = (r: object): string => (r as { erro?: string }).erro ?? `passou: ${JSON.stringify(r)}`;
  const erroDa = (r: NaConversa): unknown[] => [r.ok, r.dados.erro, r.quemPode ?? null];
  const casos = (): Promise<any[]> =>
    q(`select c.nome, to_char(a.dia, 'YYYY-MM-DD') as dia, to_char(a.hora, 'HH24:MI') as hora, a.onde, a.fazia, a.viu, a.parte, a.atendida, a.atendida_onde, a.unidade_id::text as loja
          from sst_acidente a join colaborador c on c.id = a.colaborador_id where a.tenant_id = $1 order by a.ordem`, [T]);
  /** O acidente contado no desenho, até o botão. */
  const contou = async (u: AuthUser, unidade: string | null, muda: Record<string, unknown> = {}, falas = FALAS): Promise<Pronto<AbrirDitado>> => {
    const r = await mister().prepararAbrir(u, unidade, { ...DITADO, ...muda }, falas);
    if ('erro' in r) throw new Error(r.erro);
    return r;
  };
  const abre = async (u: AuthUser, unidade: string | null, muda: Record<string, unknown> = {}, falas = FALAS): Promise<string> => {
    const p = await contou(u, unidade, muda, falas);
    return (await mister().abrir(u, p.lojaId, p.ditado, randomUUID(), aqui)).caso!;
  };
  const fechaOsAcidentes = () => q(`insert into sst_ajuste (tenant_id, gerente_ve_acidentes) values ($1, false) on conflict (tenant_id) do update set gerente_ve_acidentes = false`, [T]);
  const FECHADO = 'O presidente deixou os acidentes só com ele. Se alguém se machucou, fale com ele agora: o prazo para comunicar é o dia útil seguinte.';

  describe('a saúde e segurança pela conversa com o Mister', () => {
    it('a conversa do desenho: nada se grava antes do toque; a ficha abre, o que falta é perguntado, e o que aconteceu não volta para a IA', async () => {
      const { gerente, gente } = await banco.lojasDoDesenho();
      jest.setSystemTime(NOITE);
      const daqui = banco.centro.id;
      const p = await contou(gerente, daqui);
      expect(p).toEqual({
        lojaId: daqui, titulo: 'Abrir a ficha de quem se machucou',
        ditado: { pessoa: gente.bia, dia: '2027-02-22', hora: '21:40', respostas: { fazia: 'Tirando o cesto da fritadeira nova', viu: 'Téo', atendidaOnde: 'na UPA', atendida: true } },
        linhas: ['Quem: Bia, auxiliar de cozinha', 'Loja: Loja Centro', 'Quando: hoje, às 21:40', 'O que fazia: Tirando o cesto da fritadeira nova', 'Quem viu: Téo', 'Foi atendida: sim, na UPA'],
        semNome: ['Loja: Loja Centro', 'Quando: hoje', '3 respostas da ficha'],
      });
      expect(await casos()).toEqual([]);

      const chave = randomUUID();
      const r = await mister().abrir(gerente, p.lojaId, p.ditado, chave, aqui);
      expect(r.texto).toBe(
        [
          'Caso aberto. A loja tem até terça, 23/02 para comunicar. Vale mesmo que a pessoa não fique fora.',
          'Se der, mande aqui uma foto do lugar, sem a pessoa na foto. O papel do médico não precisa vir para cá: ele vai dela direto ao contador.',
          'Ainda falta saber: onde foi, a parte do corpo e se estava com o equipamento de proteção. Pode me responder aqui.',
          `A ficha: ${daFicha(r.caso!)}`,
        ].join('\n\n'),
      );
      expect(await casos()).toEqual([
        { nome: 'Bia', dia: '2027-02-22', hora: '21:40', onde: null, fazia: 'Tirando o cesto da fritadeira nova', viu: 'Téo', parte: null, atendida: true, atendida_onde: 'na UPA', loja: daqui },
      ]);
      // O mesmo toque outra vez não abre outra.
      expect((await mister().abrir(gerente, p.lojaId, p.ditado, chave, aqui)).texto.split('\n')[0]).toBe('Esta ficha já estava aberta.');
      expect(await casos()).toHaveLength(1);
      const trilha = JSON.stringify([...(await banco.trilhaDoAcidente('')), ...(await banco.trilhaDoAcidente('_ficha'))]);
      expect(trilha).not.toMatch(/Bia|cesto|fritadeira|UPA|T[ée]o/i);

      // A manhã seguinte, como o Mister a lê: o prazo e o que falta, sem o que aconteceu.
      jest.setSystemTime(new Date(`${HOJE_DO_DESENHO}T08:05:00-03:00`));
      const lido = await mister().consultar(gerente, daqui, pergunta('acidentes', 'bia'));
      expect(lido).toMatchObject({
        ok: true, rota: `/saude-trabalho?parte=acidentes&caso=${r.caso}`,
        dados: { quem: 'Bia', sub: 'Auxiliar de cozinha · Loja Centro', faltaResponder: ['onde foi', 'a parte do corpo', 'se estava com o equipamento de proteção'], fotosDoLugar: 0 },
      });
      const todos = await mister().consultar(gerente, daqui, pergunta('acidentes'));
      expect(todos.dados).toMatchObject({ quantos: { faltaComunicar: 1, comOContador: 0, comunicados: 0 }, casos: [{ quem: 'Bia', situacao: 'É hoje' }], oCasoAberto: { quem: 'Bia' } });
      for (const x of [lido, todos]) expect(JSON.stringify(x)).not.toMatch(/cesto|fritadeira|UPA|T[ée]o/i);
    });

    it('o presidente não precisa dizer a loja: vale a do cadastro da pessoa; o nome, o dia e o que não cabe na ficha pedem a pergunta certa', async () => {
      const { presidente, gente } = await banco.lojasDoDesenho();
      jest.setSystemTime(NOITE);
      expect(await contou(presidente, null, { quem: 'Diego' }, ['o diego caiu', ...FALAS])).toMatchObject({ lojaId: banco.norte.id, ditado: { pessoa: gente.diego }, linhas: expect.arrayContaining(['Loja: Loja Norte']) });
      // Dita a loja, vale ela: o acidente é de onde aconteceu.
      expect((await contou(presidente, banco.centro.id, { quem: 'Diego' }, ['o diego caiu', ...FALAS])).lojaId).toBe(banco.centro.id);

      const recusa = async (muda: Record<string, unknown>, falas = FALAS) => erro(await mister().prepararAbrir(presidente, null, { ...DITADO, ...muda }, falas));
      expect(await recusa({ quem: '' })).toBe('Falta saber quem se machucou. Pergunte e mande o nome em quem.');
      expect(await recusa({ quem: 'Zuleica' }, ['a zuleica caiu', ...FALAS])).toMatch(/^Não achei essa pessoa entre os empregados desta loja\./);
      expect(await recusa({ quem: 'Rafael' })).toBe('O nome tem de ser o que foi dito nesta conversa. Pergunte de novo e use as mesmas palavras.');
      expect(await recusa({ dia: '2027-02-23' })).toBe('Esse dia ainda não chegou. Confirme com a pessoa em que dia foi.');
      expect(await recusa({ fazia: 'Tirando o cesto; teve queimadura de segundo grau' })).toMatch(/^A ficha não guarda o que o médico disse/);
      // O nome inteiro do cadastro vale; o pedaço que serve para duas pessoas pede a pergunta.
      await banco.pessoa(T, 'Bia Lima', banco.norte);
      expect((await contou(presidente, null)).linhas[0]).toBe('Quem: Bia, auxiliar de cozinha');
      await banco.pessoa(T, 'Caio Neves', banco.centro);
      await banco.pessoa(T, 'Caio Brandão', banco.norte);
      const deCaio = (quem: string, disse: string) => recusa({ quem }, [disse, ...FALAS]);
      expect([await deCaio('Caio', 'o caio caiu'), await deCaio('Caio Neves', 'o caio caiu')].map((x) => x.replace(/: .*\. /, ': <os dois>. '))).toEqual([
        'Há mais de uma pessoa com esse nome: <os dois>. Pergunte qual.', 'Há mais de uma pessoa com esse nome: <os dois>. Pergunte qual.',
      ]);
      expect((await contou(presidente, null, { quem: 'Caio Neves' }, ['foi o caio neves', ...FALAS])).linhas[1]).toBe('Loja: Loja Centro');
      await banco.saiu(gente.teo, '2027-02-19');
      expect(await recusa({ quem: 'Téo' })).toBe('Essa pessoa saiu em 19/02/2027, antes desse dia. Confirme o dia com quem contou.');
      expect(await casos()).toEqual([]);
    });

    it('com o ajuste desligado o gerente não lê, não abre e não completa; a outra loja e a outra empresa também não', async () => {
      const { presidente, gerente, gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      jest.setSystemTime(NOITE);
      const id = await abre(presidente, null);
      const vizinha = await banco.usuario(T2, 'Vera Vizinha', 'presidente', null);
      await banco.loja(T2, 'Loja da vizinha');
      // A gerente da outra loja: o caso não existe para ela, nem o nome.
      expect(erroDa(await mister().consultar(gerenteDoNorte, banco.norte.id, pergunta('acidentes', 'Bia')))).toEqual([false, 'Não achei ficha de acidente dessa pessoa. Se ela se machucou agora, siga por acidente_abrir.', null]);
      expect(erro(await mister().prepararAnotar(gerenteDoNorte, banco.norte.id, { onde: 'na cozinha' }, ['foi na cozinha']))).toMatch(/^Não há ficha de acidente aberta/);
      expect(erro(await mister().prepararAbrir(gerenteDoNorte, banco.norte.id, DITADO, FALAS))).toMatch(/^Não achei essa pessoa/);
      expect(erro(await mister().prepararAbrir(vizinha, null, DITADO, FALAS))).toMatch(/^Não achei essa pessoa/);
      expect(await mister().deQuemEAFicha(gerenteDoNorte, banco.norte.id, id)).toBeNull();
      const [antes] = await casos();
      const tenta = (u: AuthUser, loja: string) => recusou(mister().anotar(u, loja, { caso: id, respostas: { viu: 'Ana' }, antes: { viu: 'Téo' } }, aqui));
      expect([(await tenta(gerenteDoNorte, banco.norte.id))[1], (await tenta(vizinha, banco.centro.id))[1]]).toEqual(['CASO_NAO_ENCONTRADO', 'CASO_NAO_ENCONTRADO']);

      await fechaOsAcidentes();
      expect(erroDa(await mister().consultar(gerente, banco.centro.id, pergunta('acidentes')))).toEqual([false, FECHADO, 'o presidente']);
      expect(erro(await mister().prepararAbrir(gerente, banco.centro.id, { ...DITADO, quem: 'Ana' }, ['a ana caiu', ...FALAS]))).toBe(FECHADO);
      expect(erro(await mister().prepararAnotar(gerente, banco.centro.id, { onde: 'na cozinha' }, ['foi na cozinha']))).toBe(FECHADO);
      expect((await tenta(gerente, banco.centro.id))[1]).toBe('ACIDENTES_FECHADOS');
      expect(JSON.stringify((await mister().consultar(gerente, banco.centro.id, pergunta('equipe'))).dados)).not.toMatch(/machucou|acidente/i);
      expect((await mister().consultar(presidente, null, pergunta('acidentes', 'Bia'))).ok).toBe(true);
      expect(await casos()).toEqual([antes]);
      expect(gente.bia).toBeDefined();
    });

    it('a ficha que já existe se completa pela conversa: só o que muda, e sem passar por cima do que alguém mudou na tela', async () => {
      const { presidente, gerente, gente } = await banco.lojasDoDesenho();
      const daqui = banco.centro.id;
      jest.setSystemTime(NOITE);
      expect(erro(await mister().prepararAnotar(gerente, daqui, { onde: 'na cozinha' }, ['foi na cozinha']))).toMatch(/^Não há ficha de acidente aberta para completar\. Se alguém se machucou agora, use acidente_abrir\./);
      const id = await abre(gerente, daqui);
      expect(erro(await mister().prepararAbrir(gerente, daqui, DITADO, FALAS))).toMatch(/^Já há uma ficha aberta desta pessoa nesse dia\./);

      const falas = ['ela tava com a luva sim. foi na cozinha, na mão direita', ...FALAS];
      const ditas = { onde: 'Na cozinha', parte: 'mao_direita', equipamento: 'estava', viu: 'Téo' };
      const p = (await mister().prepararAnotar(gerente, daqui, ditas, falas)) as Pronto<AnotarDitado>;
      expect(p).toEqual({
        lojaId: daqui, titulo: 'Guardar na ficha do acidente',
        ditado: { caso: id, respostas: { onde: 'Na cozinha', parte: 'mao_direita', equipamento: 'estava' }, antes: { onde: null, parte: null, equipamento: null } },
        linhas: ['De quem: Bia, hoje', 'Onde: Na cozinha', 'Parte do corpo: mão direita', 'Equipamento de proteção: estava usando'], semNome: ['Loja: Loja Centro', '3 respostas da ficha'],
      });
      const r = await mister().anotar(gerente, daqui, p.ditado, aqui);
      expect(r).toEqual({ caso: id, texto: `Guardado. Falta mandar ao contador, com o seu PIN.\n\nPara ver e mandar ao contador: ${daFicha(id)}` });
      expect(erro(await mister().prepararAnotar(gerente, daqui, ditas, falas))).toBe('Isso já está na ficha. Ela está completa: falta mandar ao contador, na tela.');

      // O presidente mudou quem viu enquanto o gerente lia a mensagem: o toque dele não passa por cima, e o resto da ficha não atrapalha.
      const doGerente = (await mister().prepararAnotar(gerente, daqui, { viu: 'Rafael' }, ['quem viu foi o rafael', ...FALAS])) as Pronto<AnotarDitado>;
      const caso = await acidentes().ver(presidente, null, id);
      await acidentes().ficha(presidente, null, id, { onde: 'Na lavagem', versao: caso.versao });
      expect((await mister().anotar(gerente, daqui, doGerente.ditado, aqui)).caso).toBe(id);
      const outra = (await mister().prepararAnotar(gerente, daqui, { viu: 'Ana' }, ['quem viu foi a ana', ...FALAS])) as Pronto<AnotarDitado>;
      await acidentes().ficha(presidente, null, id, { viu: 'Marina', versao: (await acidentes().ver(presidente, null, id)).versao });
      expect(await recusou(mister().anotar(gerente, daqui, outra.ditado, aqui))).toEqual([409, 'CASO_MUDOU', 'Alguém mudou essa resposta na tela depois que eu perguntei. Nada foi gravado: confira a ficha.']);
      expect((await casos())[0]).toMatchObject({ onde: 'Na lavagem', viu: 'Marina' });
      // Duas mensagens com a mesma resposta: a segunda encontra o que a primeira guardou, e não acusa mudança de ninguém.
      const [uma, duas] = [await mister().prepararAnotar(gerente, daqui, { viu: 'Rafael' }, ['foi o rafael', ...FALAS]), await mister().prepararAnotar(gerente, daqui, { viu: 'Rafael' }, ['foi o rafael', ...FALAS])];
      await mister().anotar(gerente, daqui, (uma as Pronto<AnotarDitado>).ditado, aqui);
      expect((await mister().anotar(gerente, daqui, (duas as Pronto<AnotarDitado>).ditado, aqui)).texto).toMatch(/^Já estava assim\./);
      expect(gente.teo).toBeDefined();
    });

    it('com duas fichas abertas ele pergunta de quem é; a que já tem o número sai da conversa', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      jest.setSystemTime(NOITE);
      const daBia = await abre(presidente, null);
      await abre(presidente, null, { quem: 'Diego', viu: '' }, ['o diego escorregou', ...FALAS]);
      const anota = (quem: string) => mister().prepararAnotar(presidente, null, { quem, onde: 'na cozinha' }, ['foi na cozinha', ...FALAS]);
      expect(erro(await anota(''))).toBe('Há mais de uma ficha aberta: Diego, de 22/02/2027 e Bia, de 22/02/2027. Pergunte de quem é e mande o nome em quem.');
      expect(await anota('Diego')).toMatchObject({ lojaId: banco.norte.id });
      expect(erro(await anota('Rafael'))).toMatch(/^Não há ficha aberta dessa pessoa\. Se alguém se machucou agora, use acidente_abrir\./);
      // Outro acidente da mesma pessoa: a tela tem a lista, a conversa não adivinha qual é.
      await abre(presidente, null, { dia: '2027-02-19', hora: '10:00' }, ['a bia tambem se machucou na sexta', ...FALAS]);
      expect(erro(await anota('Bia'))).toBe('Essa pessoa tem 2 fichas abertas, de 22/02/2027 e 19/02/2027. Peça para ela completar na tela, em Pessoas › Saúde e segurança, em Acidentes.');
      const lida = await mister().consultar(presidente, null, pergunta('acidentes', 'Bia'));
      expect(lida.dados).toMatchObject({ quem: 'Bia', outrosCasosDaPessoa: 1 });

      const { versao } = await acidentes().ver(presidente, null, daBia);
      await contador().numero(presidente, null, daBia, { numero: NUMERO_DO_DESENHO, dia: '2027-02-22', versao });
      expect(await anota('Bia')).toMatchObject({ linhas: expect.arrayContaining(['De quem: Bia, na sexta, 19/02']) });
      expect(depois).toBeDefined();
    });

    it('a equipe, uma pessoa e a loja: o mesmo que a tela dela mostra, e nada além', async () => {
      const { presidente, gerente, gente } = await banco.lojasDoDesenho();
      const daqui = banco.centro.id;
      const tela = await servicoDaEquipe(banco).lista(gerente, daqui, {});
      const lida = await mister().consultar(gerente, daqui, pergunta('equipe'));
      expect([lida.ok, lida.rota]).toEqual([true, '/saude-trabalho']);
      expect((lida.dados.naoEstaoEmDia as any[]).map((x) => [x.nome, x.situacao, x.porQue])).toEqual(tela.linhas.filter((x) => x.situacao !== 'ok').map((x) => [x.nome, x.selo.texto, x.frase]));
      expect(lida.dados.quantas).toEqual({ pessoas: 8, exameAntes: 0, venceLogo: tela.contagem.vence, faltaAlgo: tela.contagem.falta, emDia: tela.contagem.ok });

      // Alguém da outra loja não existe para o gerente. O presidente que falou da Centro acha a pessoa na outra.
      expect(erroDa(await mister().consultar(gerente, daqui, pergunta('equipe', 'Caíque')))[1]).toMatch(/^Não achei essa pessoa na equipe\./);
      const caique = await mister().consultar(presidente, daqui, pergunta('equipe', 'caique'));
      expect(caique).toMatchObject({ ok: true, rota: `/saude-trabalho?pessoa=${gente.caique}`, dados: { nome: 'Caíque', loja: 'Loja Norte' } });
      expect(JSON.stringify(caique.dados)).toContain('25/02');
      const daGaveta = await servicoDaEquipe(banco).gaveta(presidente, null, gente.caique);
      expect((caique.dados.exame as string[]).length).toBe(daGaveta.exame.dados.length + (daGaveta.exame.mudanca ? 1 : 0));

      const loja = await mister().consultar(gerente, daqui, pergunta('loja', '', 'programa'));
      const daTela = await new SaudeLojaService(banco.db).ver(gerente, daqui, {});
      expect([loja.rota, loja.dados.loja, loja.dados.textoParaQuemFezOPrograma]).toEqual([`/saude-trabalho?parte=loja&loja=${daqui}`, 'Loja Centro', daTela.dialogos!.escrever!.texto]);
      expect(loja.dados.resumo).toBe(`${daTela.faixa.titulo}. ${daTela.faixa.texto}`);
      // O presidente sem dizer a loja: cada uma, com o que pede atenção.
      const asDuas = await mister().consultar(presidente, null, pergunta('loja'));
      expect([asDuas.rota, (asDuas.dados.lojas as any[]).map((x) => x.loja)]).toEqual(['/saude-trabalho?parte=loja', ['Loja Centro', 'Loja Norte']]);
      const frio = await mister().consultar(presidente, null, pergunta('loja', '', 'frio'));
      expect((frio.dados.lojas as any[]).map((x) => x.itens.length)).toEqual([0, 1]);
      for (const x of [lida, caique, loja, asDuas, frio]) {
        const t = JSON.stringify({ ...x.dados, comoFalar: undefined });
        expect([DIZ_QUEM_ESTA_APTO.test(t), t.includes('—')]).toEqual([false, false]);
      }
    });

    it('a tarefa da máquina: quem pode receber, para quem vai, e o que muda antes do toque', async () => {
      const { gerente, gerenteDoNorte, presidente, gente } = await banco.lojasDoDesenho();
      const daqui = banco.centro.id;
      expect(erro(await mister().prepararPassar(gerente, daqui, { tarefa: MOER, paraQuem: 'Ana' }))).toBe('Não há tarefa de máquina de hoje esperando alguém com o treino.');
      await noTurno(gente.ana, banco.centro, '10:00', '18:00');
      const t = await nova(banco.centro, MOER, gente.teo, '16:00');
      const lida = await mister().consultar(gerente, daqui, pergunta('maquina'));
      expect(lida).toMatchObject({ ok: true, rota: `/saude-trabalho?parte=loja&loja=${daqui}` });
      expect(lida.dados).toMatchObject({
        loja: 'Loja Centro', maquinas: [{ nome: 'Moedor de carne' }],
        tarefasDeHojeSemTreino: [{ tarefa: MOER, as: '16:00', estaCom: 'ninguém', porQue: 'Quem tem o treino do moedor e está no turno: Ana.', quemPodeReceber: ['Ana'], treinaramForaDoTurno: ['Rafael'] }],
      });
      // As duas lojas, para o presidente.
      expect(((await mister().consultar(presidente, null, pergunta('maquina'))).dados.lojas as any[]).map((x) => [x.loja, x.tarefasDeHojeSemTreino.length])).toEqual([['Loja Centro', 1], ['Loja Norte', 0]]);

      const passar = async (o: object, u = gerente, loja: LojaDoTeste = banco.centro) => (await mister().prepararPassar(u, loja.id, o)) as Pronto<PassarDitado>;
      const p = await passar({ tarefa: 'a tarefa do moedor', paraQuem: 'ana' });
      expect(p).toMatchObject({
        lojaId: daqui, titulo: 'Passar a tarefa da máquina', ditado: { tarefa: t.id, titulo: MOER, dono: null, para: { id: gente.ana, nome: 'Ana' } },
        linhas: [`Tarefa: "${MOER}", às 16:00, de hoje`, 'Loja: Loja Centro', 'Está sem dono', 'Vai para: Ana', 'Ana tem o treino do moedor e está no turno'],
      });
      // Sem dizer para quem: a única que está no turno. Quem não tem o treino não recebe, com o motivo.
      expect((await passar({ tarefa: '', paraQuem: '' })).ditado.para.nome).toBe('Ana');
      expect((await passar({ tarefa: '', paraQuem: 'Rafael' })).linhas.at(-1)).toBe('Rafael tem o treino do moedor, e não está no turno');
      expect(erro(await passar({ tarefa: '', paraQuem: 'Téo' }))).toBe('Essa pessoa não tem o treino dessa máquina. Quem tem o treino do moedor e está no turno: Ana.');
      expect(erro(await passar({ tarefa: 'limpar a chapa', paraQuem: 'Ana' }))).toBe(`Não achei essa tarefa. As que esperam alguém com o treino: "${MOER}", às 16:00, na Loja Centro. Pergunte qual.`);
      expect(erro(await passar({}, gerenteDoNorte, banco.norte))).toBe('Não há tarefa de máquina de hoje esperando alguém com o treino.');

      // Só confere: quem grava é o serviço de Tarefas.
      expect(await mister().conferirTarefa(gerente, daqui, p.ditado)).toMatchObject({ id: t.id, dono: null, maquina: 'moedor' });
      expect((await gravada(t.id)).dono).toBeNull();
      const MUDOU = [409, 'TAREFA_MUDOU', 'Esta tarefa mudou depois que eu mostrei. Nada foi feito: confira em Tarefas.'];
      expect(await recusou(mister().conferirTarefa(gerenteDoNorte, banco.norte.id, p.ditado))).toEqual(MUDOU);
      await q(`update sst_treino set desfeito_em = clock_timestamp(), desfeito_por_nome = 'x' where colaborador_id = $1`, [gente.ana]);
      expect(await recusou(mister().conferirTarefa(gerente, daqui, p.ditado))).toEqual([409, 'SEM_TREINO', 'Ana não tem mais o treino em dia. Nada foi feito.']);
      await tarefas().editar(T, t.id, { colaboradorResolvidoId: gente.rafael }, 'gerente');
      expect(await recusou(mister().conferirTarefa(gerente, daqui, p.ditado))).toEqual(MUDOU);
    });

    it('o exame: a mensagem à clínica de quem vence, ou de quem a pessoa disse, e só com o "enviar" que ela escreveu', async () => {
      const { presidente, gerente, gente } = await banco.lojasDoDesenho();
      const pede = async (u: AuthUser, unidade: string | null, quem: string[], dia = '') => (await mister().pedirExame(u, unidade, quem, dia)) as any;
      expect(erro(await pede(gerente, banco.centro.id, []))).toMatch(/clínica/i);
      await banco.novo('sst_clinica', { unidade_id: banco.centro.id, tenant_id: T, nome: 'Clínica da Praça', telefone: '5521900000005' });
      const p = await pede(gerente, banco.centro.id, []);
      const tela = await new SaudeTrabalhoClinicaService(banco.db, banco.auditoria).ver(gerente, banco.centro.id, { pessoas: `${gente.dora},${gente.nilo}` });
      expect([p.quem, p.tela, p.pedido]).toEqual([['Dora', 'Nilo'], tela, { pessoas: [gente.dora, gente.nilo], dia: tela.dia, numero: 1, versao: tela.versao }]);
      expect((await pede(presidente, null, ['nilo', 'Nilo'])).pedido.pessoas).toEqual([gente.nilo]);
      expect(erro(await pede(gerente, banco.centro.id, ['Diego']))).toMatch(/^Não achei essa pessoa na equipe\./);
      expect(erro(await pede(presidente, null, ['Nilo', 'Diego']))).toMatch(/loja/i);
      expect(erro(await pede(gerente, banco.centro.id, [], '2027-02-30'))).toBe('Esse dia não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.');

      const chave = randomUUID();
      expect((await recusou(mister().mandarExame(gerente, banco.centro.id, p.pedido, 'pode mandar', chave)))[1]).toBe('FALTA_A_FRASE');
      const r = await mister().mandarExame(gerente, banco.centro.id, p.pedido, 'Enviar 1', chave);
      expect(r).toEqual({ feito: 'Mensagem 1 pronta. Falta você apertar enviar no WhatsApp.', repetido: false, abrir: `https://wa.me/5521900000005?text=${encodeURIComponent(tela.mensagem)}` });
      expect(await mister().mandarExame(gerente, banco.centro.id, p.pedido, 'Enviar 1', chave)).toEqual({ ...r, repetido: true });
      expect(erro(await pede(gerente, banco.centro.id, []))).toMatch(/^Nenhum exame de rotina está vencendo sem o pedido à clínica\./);
    });

    it('o canal para reclamar responde a qualquer pessoa, com ou sem cadastro, e nunca pede o que houve', async () => {
      const { presidente, gerente } = await banco.equipeDoDesenho();
      const daEquipe = { ...gerente, categoria: 'execucao', permissoes: {} } as unknown as AuthUser;
      const canal = async (u: AuthUser) => mister().consultar(u, banco.centro.id, pergunta('canal'));
      expect(await canal(presidente)).toMatchObject({ ok: true, rota: '/config/saude', dados: { canal: null, comoFalar: expect.stringContaining('Ele se cadastra em Configurações › Saúde e segurança') } });
      expect(await canal(daEquipe)).toMatchObject({ ok: true, rota: null, dados: { canal: null, comoFalar: expect.stringContaining('Quem cadastra é o presidente') } });
      await q(`insert into sst_ajuste (tenant_id, canal_denuncia) values ($1, 'ouvidoria.exemplo, sem dar o nome')`, [T]);
      expect(await canal(daEquipe)).toMatchObject({
        ok: true, rota: null, dados: { canal: 'ouvidoria.exemplo, sem dar o nome', textoDoCartaz: expect.stringContaining('ouvidoria.exemplo'), comoFalar: expect.stringContaining('Não anote o assunto nem o nome de ninguém') },
      });
    });

    it('a foto do lugar entra na ficha de que se falou, e a mensagem do presidente só promete o aviso que sai', async () => {
      const { gerente, gerenteDoNorte } = await banco.lojasDoDesenho();
      jest.setSystemTime(NOITE);
      const id = await abre(gerente, banco.centro.id);
      expect(await mister().deQuemEAFicha(gerente, banco.centro.id, id)).toBe('Bia, hoje');
      expect(await mister().guardarFoto(gerente, banco.centro.id, id, fotoDe('o lugar').buffer, aqui)).toBe(`Foto guardada na ficha. Se alguém aparece nela, tire pela tela: ${daFicha(id)}`);
      expect((await recusou(mister().guardarFoto(gerenteDoNorte, banco.norte.id, id, fotoDe('outra').buffer, aqui)))[1]).toBe('CASO_NAO_ENCONTRADO');
      expect((await acidentes().ver(gerente, banco.centro.id, id)).ficha.fotos).toHaveLength(1);
    });

    it('sem a peça ligada, no servidor da loja e para quem só lê, nada se prepara', async () => {
      const { gerente } = await banco.equipeDoDesenho();
      jest.setSystemTime(NOITE);
      const { suporteDe } = await import('./lista-pg.teste-spec');
      expect(erro(await mister().prepararAbrir(suporteDe(gerente), banco.centro.id, DITADO, FALAS))).not.toMatch(/^passou/);
      for (const [k, v] of [['SAUDE_E_SEGURANCA', '0'], ['EDGE_MODE', 'true']] as const) {
        const antes = process.env[k];
        process.env[k] = v;
        try {
          const frase = 'A saúde e segurança ainda não está disponível.';
          expect(erro(await mister().prepararAbrir(gerente, banco.centro.id, DITADO, FALAS))).toBe(frase);
          expect(erro(await mister().prepararPassar(gerente, banco.centro.id, {}))).toBe(frase);
          expect(erro(await mister().pedirExame(gerente, banco.centro.id, [], ''))).toBe(frase);
          expect((await mister().consultar(gerente, banco.centro.id, pergunta('canal'))).dados.erro).toBe(frase);
        } finally {
          if (antes === undefined) delete process.env[k];
          else process.env[k] = antes;
        }
      }
      expect(await casos()).toEqual([]);
    });
  });

  describe('o aviso que o Mister promete ao gerente', () => {
    const antes = process.env.MISTER_AVISOS_LIGADOS;
    beforeAll(() => void (process.env.MISTER_AVISOS_LIGADOS = '1'));
    afterAll(() => {
      if (antes === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
      else process.env.MISTER_AVISOS_LIGADOS = antes;
    });

    it('sai para o presidente que tem o WhatsApp ligado; com o aviso desligado, ou quando quem abriu é ele, não se promete', async () => {
      const { presidente, gerente } = await banco.lojasDoDesenho();
      jest.setSystemTime(NOITE);
      const promete = async (u: AuthUser, quem: string): Promise<boolean> => {
        const p = await contou(u, u === gerente ? banco.centro.id : null, { quem }, [`${quem} caiu`, ...FALAS]);
        return (await mister().abrir(u, p.lojaId, p.ditado, randomUUID(), aqui)).texto.includes('O presidente recebe o meu aviso em alguns minutos.');
      };
      expect(await promete(gerente, 'Bia')).toBe(false);
      await banco.novo('mister_vinculo', { tenant_id: T, colaborador_id: presidente.colaboradorId, telefone: '5521900001000', ligado_em: '2026-01-01T12:00:00Z' });
      expect(await promete(gerente, 'Téo')).toBe(true);
      expect(await promete(presidente, 'Rafael')).toBe(false);
      await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'saude_acidente', false, '{presidente}')`, [T]);
      expect(await promete(gerente, 'Ana')).toBe(false);
      const ditas = (await casos()).map((c) => c.nome);
      expect(ditas).toEqual(['Bia', 'Téo', 'Rafael', 'Ana']);
      expect(naoCabeNaFicha('caiu')).toBeNull();
    });
  });
}
