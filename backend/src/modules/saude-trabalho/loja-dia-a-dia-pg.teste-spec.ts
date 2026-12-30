import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { AlertaKdsService } from '../kds/alerta-kds.service';
import { TarefaInstanciaService } from '../tarefa/tarefa-instancia.service';
import { codigos, recusou, type BancoDaSaude, type LojaDoTeste } from './banco-da-saude.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import { botoesDe, item } from './loja-pg.teste-spec';
import { MinhaSaudeService } from './minha-saude.service';
import { SaudeCamaraService } from './saude-camara.service';
import { SaudeLojaRotina } from './saude-loja.rotina';
import { SaudeLojaService } from './saude-loja.service';
import { SaudeMuralService } from './saude-mural.service';
import { SaudeTarefasService } from './saude-tarefas.service';
import { SaudeTextosService } from './saude-textos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA A DIA DA LOJA (fase SS2): a foto da saída livre e a vistoria em Tarefas, o aviso no mural, a câmara fria com a pausa na tela da cozinha e
// o texto segurado. Cada um uma vez só, na loja de quem pede.

export function provaDoDiaADia(banco: BancoDaSaude): void {
  const { q, T, T2 } = banco;
  const ver = (u: AuthUser, loja: LojaDoTeste, unidade: string | null = null) => new SaudeLojaService(banco.db).ver(u, unidade, { loja: loja.id });
  const tarefas = (trilha = banco.auditoria) => new SaudeTarefasService(banco.db, trilha);
  const mural = (trilha = banco.auditoria) => new SaudeMuralService(banco.db, trilha);
  const camara = (trilha = banco.auditoria) => new SaudeCamaraService(banco.db, trilha);
  const textos = () => new SaudeTextosService(banco.db, banco.auditoria);
  const minha = () => new MinhaSaudeService(banco.db, banco.auditoria);
  const de = (id: string) => ({ tenantId: T, colaboradorId: id, categoria: 'execucao', nome: 'Quem entrou', permissoes: {} }) as unknown as AuthUser;
  const as = (hora: string, dia = '2027-02-23') => new Date(`${dia}T${hora}:00-03:00`);
  const dadosDe = (g: any): string[] => g.partes.flatMap((p: any) => p.dados.map((x: any) => `${x.rotulo}: ${x.valor}${x.sub ? ` (${x.sub})` : ''}`));

  /** As telas da cozinha, de mentira: o que cada uma receberia. */
  const naCozinha = () => {
    const vistos: any[] = [];
    const eventos = { emit: (nome: string, x: any) => nome === 'kds.alerta.mostrar' && vistos.push(x) } as any;
    return { vistos, rotina: new SaudeLojaRotina(banco.db, new AlertaKdsService(banco.db, eventos)), semBanco: new SaudeLojaRotina(banco.db, new AlertaKdsService({ insert: () => { throw new Error('sem banco'); } } as any, eventos)) };
  };

  describe('a foto da saída livre', () => {
    const pedidas = (loja: LojaDoTeste) =>
      q(
        `select to_char(x.data, 'YYYY-MM-DD') as dia, x.estado, x.deleted_at is not null as tirada, x.colaborador_resolvido_id::text as de, (select f.categoria from funcao f where f.id = x.funcao_id) as funcao, d.recorrencia_tipo as repete, d.id::text as def, x.id::text as id
           from tarefa_instancia x join tarefa_def d on d.id = x.tarefa_def_id where x.tenant_id = $1 and x.unidade_id = $2 and d.titulo like 'Foto da saída%' order by x.data, x.created_at, x.id`,
        [T, loja.id],
      );
    const mandou = (id: string, quem: string, quando: Date) =>
      q(`update tarefa_instancia set estado = 'feita', concluido_em = $2, concluido_por_id = $3, foto_ref = 'foto-de-hoje' where id = $1`, [id, quando, quem]);

    it('a de hoje entra uma vez em Tarefas, com a gerência; depois que ela chega, dá para pedir outra', async () => {
      const { gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      const pedir = () => tarefas().pedirFoto(gerenteDoNorte, banco.norte.id, banco.norte.id, {});
      const r = await pedir();
      expect(r).toMatchObject({ feito: 'Pedi a foto em Tarefas.', repetido: false });
      expect(botoesDe(item(r.loja, 'saida').gaveta)).toEqual(['Ver a foto']);
      expect(item(r.loja, 'saida').gaveta.partes[0].dica).toContain('A foto de hoje já está na lista de tarefas.');
      expect(await pedir()).toMatchObject({ feito: 'A foto de hoje já está em Tarefas.', repetido: true });
      const [, nova, ...mais] = await pedidas(banco.norte);
      expect([nova.dia, nova.estado, nova.repete, mais.length]).toEqual(['2027-02-23', 'pendente', 'avulsa', 0]);
      // Duas pessoas na gerência da loja: vai à função, e quem estiver pega.
      expect([nova.funcao, nova.de]).toEqual(['gerente', null]);
      expect((await banco.trilha('foto_da_saida'))[0]).toEqual({ detalhe: { dia: '2027-02-23' }, de: null, loja: banco.norte.id });

      await mandou(nova.id, gente.diego, as('11:40'));
      expect(dadosDe(item(await ver(gerenteDoNorte, banco.norte, banco.norte.id), 'saida').gaveta)).toEqual(['Quando: Hoje, às 11:40', 'Quem: Diego']);
      expect(await pedir()).toMatchObject({ feito: 'Pedi a foto em Tarefas.', repetido: false });
      expect((await pedidas(banco.norte)).filter((x) => x.dia === '2027-02-23').map((x) => x.estado)).toEqual(['feita', 'pendente']);
    });

    it('todo dia: a de cada dia nasce uma vez, a que alguém tirou hoje não volta, e parar deixa o que já foi feito', async () => {
      const { gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      await q(`update tarefa_def set recorrencia_tipo = 'avulsa' where tenant_id = $1 and unidade_id = $2`, [T, banco.norte.id]);
      const todoDia = (ligado: boolean) => tarefas().todoDia(gerenteDoNorte, banco.norte.id, banco.norte.id, { ligado });
      const { rotina } = naCozinha();
      const roda = (dia: string) => rotina.porAsFotosDeHoje(as('05:00', dia), T);
      expect(botoesDe(item(await ver(gerenteDoNorte, banco.norte, banco.norte.id), 'saida').gaveta)).toEqual(['Pedir a foto de hoje', 'Pedir todo dia *', 'Ver a foto']);
      expect(await roda('2027-02-23')).toBe(0);

      const r = await todoDia(true);
      expect(r).toMatchObject({ feito: 'A partir de hoje, a foto entra em Tarefas todo dia.', repetido: false });
      expect(botoesDe(item(r.loja, 'saida').gaveta)).toEqual(['Ver a foto', 'Parar de pedir todo dia']);
      expect(await todoDia(true)).toMatchObject({ feito: 'Já peço a foto todo dia.', repetido: true });
      const deHoje = (await pedidas(banco.norte)).at(-1)!;
      expect([deHoje.dia, deHoje.estado, deHoje.repete]).toEqual(['2027-02-23', 'pendente', 'diaria']);
      expect(await roda('2027-02-23')).toBe(0);

      expect([await roda('2027-02-24'), await roda('2027-02-24')]).toEqual([1, 0]);
      const amanha = (await pedidas(banco.norte)).at(-1)!;
      expect([amanha.dia, amanha.estado]).toEqual(['2027-02-24', 'pendente']);
      await q(`update tarefa_instancia set deleted_at = now() where id = $1`, [amanha.id]);
      expect(await roda('2027-02-24')).toBe(0);

      await mandou(deHoje.id, gente.diego, as('09:10'));
      expect([await roda('2027-02-25')]).toEqual([1]);
      expect(await todoDia(false)).toMatchObject({ feito: 'Parei de pedir a foto todo dia.', repetido: false });
      expect(await todoDia(false)).toMatchObject({ repetido: true });
      expect((await pedidas(banco.norte)).filter((x) => x.def === deHoje.def).map((x) => [x.dia, x.estado, x.tirada])).toEqual([
        ['2027-02-23', 'feita', false], ['2027-02-24', 'pendente', true], ['2027-02-25', 'pendente', true],
      ]);
      expect(await roda('2027-02-26')).toBe(0);
      expect(dadosDe(item(await ver(gerenteDoNorte, banco.norte, banco.norte.id), 'saida').gaveta)[0]).toBe('Quando: Hoje, às 09:10');
      expect((await banco.trilha('saida_todo_dia')).slice(0, 2).map((x) => x.detalhe)).toEqual([{ ligado: false }, { ligado: true }]);
      // Ligar de novo volta a mesma, sem abrir outra: a de hoje já chegou, e a próxima é a de amanhã.
      await todoDia(true);
      expect((await pedidas(banco.norte)).filter((x) => x.dia === '2027-02-23' && !x.tirada).length).toBe(1);
      expect(await roda('2027-02-26')).toBe(1);
    });

    it('a loja que já tem a foto de hoje começa amanhã, e a vistoria do mês entra uma vez, com os três itens', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      await q(`update tarefa_def set recorrencia_tipo = 'avulsa' where tenant_id = $1 and unidade_id = $2`, [T, banco.centro.id]);
      await tarefas().todoDia(presidente, null, banco.centro.id, { ligado: true });
      expect((await pedidas(banco.centro)).map((x) => [x.dia, x.estado])).toEqual([['2027-02-23', 'feita']]);

      const r = await tarefas().vistoria(presidente, null, banco.centro.id, {});
      expect(r.feito).toBe('Os três itens entraram em Tarefas, para conferir hoje.');
      expect(botoesDe(item(r.loja, 'banheiro').gaveta)).toEqual([]);
      expect(await tarefas().vistoria(presidente, null, banco.centro.id, {})).toMatchObject({ repetido: true });
      const [v, ...mais] = await q(`select d.descricao, to_char(x.data, 'YYYY-MM-DD') as dia from tarefa_instancia x join tarefa_def d on d.id = x.tarefa_def_id where x.tenant_id = $1 and d.titulo like 'Vistoria%'`, [T]);
      expect([v.dia, mais.length]).toEqual(['2027-02-23', 0]);
      expect(v.descricao).toMatch(/vestiário com armário que tranca.*; lugar limpo para comer, com mesa e assento; água potável\.$/);
      // No mês seguinte, é outra. A lista de Tarefas é a de sempre.
      expect(await tarefas().vistoria(presidente, null, banco.centro.id, {}, as('09:00', '2027-03-01'))).toMatchObject({ repetido: false });
      expect((await new TarefaInstanciaService(banco.db).findAll(T, '2027-02-23')).filter((x) => x.titulo?.startsWith('Vistoria')).map((x) => [x.estado, x.prioridade])).toEqual([['pendente', 'alta']]);
    });
  });

  describe('o aviso no mural', () => {
    it('publica o texto pronto na loja, uma vez; lembra quem não leu, uma vez por dia; e quem lê é a própria pessoa', async () => {
      const { gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      const { versao } = await ver(gerenteDoNorte, banco.norte, banco.norte.id);
      const corpo = { versao, pedido: randomUUID() };
      const publicar = (c = corpo) => mural().publicar(gerenteDoNorte, banco.norte.id, banco.norte.id, c);
      const r = await publicar();
      expect(r).toMatchObject({ feito: 'Publicado no mural. Mostro quem leu.', repetido: false });
      expect(await publicar()).toMatchObject({ repetido: true, anotacao: r.anotacao });
      expect((await recusou(publicar({ versao, pedido: randomUUID() })))[1]).toBe('LOJA_MUDOU');
      const comunicados = await q(`select titulo, corpo, audiencia, unidade_id::text as loja from comunicado where tenant_id = $1 and unidade_id = $2`, [T, banco.norte.id]);
      expect(comunicados).toHaveLength(1);
      expect(comunicados[0]).toMatchObject({ titulo: 'Vacina e exame preventivo', audiencia: 'loja', loja: banco.norte.id });
      expect(comunicados[0].corpo).toMatch(/até 3 dias por ano para o exame preventivo, sem desconto/);
      expect(dadosDe(item(r.loja, 'mural').gaveta)).toEqual(['Publicado em: 23/02/2027', 'Leram: 0 de 8']);
      // Antes do lembrete, ele está só no mural.
      expect((await minha().emTarefas(de(gente.diego))).itens.filter((x) => x.que === 'aviso')).toEqual([]);

      const lembrar = (agora?: Date) => mural().lembrar(gerenteDoNorte, banco.norte.id, banco.norte.id, r.anotacao!, {}, agora);
      expect(await lembrar()).toMatchObject({ feito: 'Lembrete para 8 pessoas. Aparece em Tarefas, no celular de cada uma.', repetido: false });
      expect(await lembrar()).toMatchObject({ repetido: true });
      expect((await banco.trilha('mural_lembrete'))[0]).toEqual({ detalhe: { faltam: 8 }, de: null, loja: banco.norte.id });

      const dele = (await minha().emTarefas(de(gente.diego))).itens.find((x) => x.que === 'aviso')!;
      expect(dele).toMatchObject({ id: r.anotacao, titulo: 'Vacina e exame preventivo', texto: 'Está no mural da loja.', botao: 'Li o aviso' });
      const li = () => minha().confirmarEmTarefas(de(gente.diego), 'aviso', dele.id, {});
      expect(await li()).toMatchObject({ feito: 'Obrigado por ler.', repetida: false, itens: expect.not.arrayContaining([expect.objectContaining({ que: 'aviso' })]) });
      expect(await li()).toMatchObject({ feito: 'Você já tinha lido.', repetida: true });
      expect(dadosDe(item(await ver(gerenteDoNorte, banco.norte, banco.norte.id), 'mural').gaveta)).toEqual(['Publicado em: 23/02/2027', 'Leram: 1 de 8', 'Lembrei quem não leu em: 23/02/2027']);
      // Quem é de outra loja não é chamado, nem o confirma.
      expect((await recusou(minha().confirmarEmTarefas(de(gente.teo), 'aviso', dele.id, {})))[1]).toBe('ANOTACAO_NAO_ENCONTRADA');
      expect(await lembrar(as('09:00', '2027-02-24'))).toMatchObject({ feito: 'Lembrete para 7 pessoas. Aparece em Tarefas, no celular de cada uma.', repetido: false });
    });

    it('publicar de novo abre outro; o lembrete do antigo diz para abrir de novo; e com todos lidos não há o que lembrar', async () => {
      const { presidente, gente } = await banco.lojasDoDesenho();
      const l = await ver(presidente, banco.centro);
      const antigo = item(l, 'mural').gaveta.pe[0].alvo!;
      const novo = await mural().publicar(presidente, null, banco.centro.id, { versao: l.versao, pedido: randomUUID() });
      expect((await recusou(mural().lembrar(presidente, null, banco.centro.id, antigo, {})))).toEqual([404, 'AVISO_NAO_ENCONTRADO', 'Este aviso não é mais o do mural. Abra de novo.']);
      const [m] = await q(`select comunicado_id::text as id from sst_mural where id = $1`, [novo.anotacao]);
      const daCentro = await q(`select id::text as id from colaborador where tenant_id = $1 and unidade_id = $2 and id = any($3::uuid[])`, [T, banco.centro.id, Object.values(gente)]);
      for (const { id } of daCentro) await banco.novo('comunicado_leitura', { tenant_id: T, comunicado_id: m.id, colaborador_id: id });
      expect(await mural().lembrar(presidente, null, banco.centro.id, novo.anotacao!, {})).toMatchObject({ feito: 'Todos desta loja já leram.', repetido: true });
    });
  });

  describe('a câmara fria', () => {
    const contagens = () =>
      q(`select quem::text[] as quem, to_char(entrou_em at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') as entrou, lembrado_em is not null as lembrada, saiu_em is not null as sairam from sst_camara where tenant_id = $1 order by ordem`, [T]);

    it('quem entrou e a que horas, uma vez; a mesma pessoa não entra em duas; e a hora é das últimas 4', async () => {
      const { gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      const entraram = (corpo: object, agora?: Date) => camara().entraram(gerenteDoNorte, banco.norte.id, banco.norte.id, corpo, agora);
      const corpo = { quem: [gente.diego, gente.sofia], pedido: randomUUID() };
      const r = await entraram(corpo);
      expect(r).toMatchObject({ feito: 'Anotado. A pausa é das 13:40 às 14:00, e a tela da cozinha lembra.', repetido: false });
      const { gaveta } = item(r.loja, 'frio');
      expect(gaveta.partes[0]).toMatchObject({ titulo: 'Na câmara agora', linhas: [{ titulo: 'Diego e Sofia', texto: 'Entraram às 12:00. Pausa das 13:40 às 14:00', selo: null }] });
      expect(botoesDe(gaveta)).toEqual(['Já saíram *', 'Entrou mais alguém']);
      expect(await entraram(corpo)).toMatchObject({ repetido: true, anotacao: r.anotacao });
      expect((await recusou(entraram({ ...corpo, quem: [gente.diego] })))[1]).toBe('PEDIDO_USADO');
      expect(await recusou(entraram({ quem: [gente.sofia], pedido: randomUUID() }))).toEqual([409, 'JA_ESTA_DENTRO', 'Sofia já está na contagem de agora.']);
      expect((await banco.trilha('camara'))[0]).toEqual({ detalhe: { quantos: 2 }, de: null, loja: banco.norte.id });

      const outra = await entraram({ quem: [gente.paulo], hora: '11:30', pedido: randomUUID() });
      expect(outra.feito).toBe('Anotado. A pausa é das 13:10 às 13:30, e a tela da cozinha lembra.');
      expect(item(outra.loja, 'frio').gaveta.partes[0].linhas.map((x) => x.titulo)).toEqual(['Diego e Sofia', 'Paulo']);
      for (const hora of ['07:59', '12:01']) expect(await recusou(entraram({ quem: [gente.igor], hora, pedido: randomUUID() }))).toEqual([400, 'HORA_FORA', 'A hora tem de ser das últimas 4 horas.']);
      // Depois da meia-noite, "23:50" é a de ontem.
      await entraram({ quem: [gente.diego], hora: '23:50', pedido: randomUUID() }, as('00:30', '2027-02-24'));
      expect((await contagens()).at(-1)).toMatchObject({ entrou: '2027-02-23 23:50' });

      const sairam = () => camara().sairam(gerenteDoNorte, banco.norte.id, banco.norte.id, r.anotacao!, {});
      const depois = await sairam();
      expect(depois).toMatchObject({ feito: 'Anotado. A contagem parou.', repetido: false });
      expect(item(depois.loja, 'frio').gaveta.partes[0].linhas.map((x) => x.titulo)).not.toContain('Diego e Sofia');
      expect(await sairam()).toMatchObject({ repetido: true });
    });

    it('a pausa aparece na tela da cozinha na hora dela, uma vez por contagem; sem gravar, a volta seguinte tenta de novo', async () => {
      const { gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      const entrou = async (quem: string[], hora: string) => (await camara().entraram(gerenteDoNorte, banco.norte.id, banco.norte.id, { quem, hora, pedido: randomUUID() })).anotacao!;
      const saiuAntes = await entrou([gente.paulo], '11:00');
      await entrou([gente.diego, gente.sofia], '11:10');
      await camara().sairam(gerenteDoNorte, banco.norte.id, banco.norte.id, saiuAntes, {});
      const { vistos, rotina, semBanco } = naCozinha();
      expect(await rotina.lembrarAPausa(as('12:49'), T)).toBe(0);
      expect([await semBanco.lembrarAPausa(as('12:50'), T), vistos.length]).toEqual([0, 0]);
      expect([await rotina.lembrarAPausa(as('12:51'), T), await rotina.lembrarAPausa(as('12:52'), T)]).toEqual([1, 0]);
      expect(vistos).toHaveLength(1);
      expect(vistos[0]).toMatchObject({ tenantId: T, unidadeId: banco.norte.id, titulo: 'Pausa da câmara fria: Diego e Sofia', detalhe: 'Fora do frio até 13:10. A pausa conta como trabalho.', fica: true });
      const [aviso, ...mais] = await q(`select tipo, lado, entregar_na_loja, origem from alerta_kds where tenant_id = $1`, [T]);
      expect([aviso, mais.length]).toEqual([{ tipo: 'loja', lado: 'nuvem', entregar_na_loja: true, origem: 'Saúde e segurança' }, 0]);
    });

    it('com o ajuste desligado, sem tela da cozinha ou depois que a pausa passou, ninguém é lembrado, e a tela diz por quê', async () => {
      const { gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      const { rotina, vistos } = naCozinha();
      const entraram = (quem: string) => camara().entraram(gerenteDoNorte, banco.norte.id, banco.norte.id, { quem: [quem], pedido: randomUUID() });
      await entraram(gente.diego);
      await banco.novo('sst_ajuste', { tenant_id: T, lembrar_pausa: false });
      expect(await rotina.lembrarAPausa(as('13:41'), T)).toBe(0);
      const semAjuste = await entraram(gente.sofia);
      expect(semAjuste.feito).toBe('Anotado. A pausa é das 13:40 às 14:00.');
      expect(item(semAjuste.loja, 'frio').gaveta.partes[0].dica).toContain('O lembrete na tela da cozinha está desligado em');
      await q(`update sst_ajuste set lembrar_pausa = true where tenant_id = $1`, [T]);
      await q(`update equipamento set ativo = false where tenant_id = $1`, [T]);
      expect(await rotina.lembrarAPausa(as('13:41'), T)).toBe(0);
      expect(item(await ver(gerenteDoNorte, banco.norte, banco.norte.id), 'frio').gaveta.partes[0].dica).toContain('Nenhuma tela da cozinha está ligada nesta loja');
      await q(`update equipamento set ativo = true where tenant_id = $1`, [T]);
      expect(await rotina.lembrarAPausa(as('14:01'), T)).toBe(0);
      expect(vistos).toEqual([]);
      expect(await rotina.lembrarAPausa(as('13:59'), T)).toBe(2);
    });

    it('sem câmara fria não há o que contar; dois toques juntos anotam uma vez; e sem a trilha nada fica', async () => {
      const { presidente, gerenteDoNorte, gente } = await banco.lojasDoDesenho();
      expect(await recusou(camara().entraram(presidente, null, banco.centro.id, { quem: [gente.teo], pedido: randomUUID() }))).toEqual([409, 'SEM_CAMARA', 'Esta loja não tem câmara fria em Manutenção › Aparelhos.']);
      const antes = (await contagens()).length;
      const corpo = { quem: [gente.diego], pedido: randomUUID() };
      await expect(camara(banco.semTrilha).entraram(gerenteDoNorte, banco.norte.id, banco.norte.id, corpo)).rejects.toThrow('falha de propósito');
      expect((await contagens()).length).toBe(antes);
      const dois = await banco.juntas(...[1, 2].map(() => () => camara().entraram(gerenteDoNorte, banco.norte.id, banco.norte.id, corpo)));
      expect([codigos(dois), (await contagens()).length]).toEqual([['feito', 'feito'], antes + 1]);
    });
  });

  describe('o texto segurado', () => {
    it('quem escreveu desiste dele, e só o presidente o libera; a decisão não troca', async () => {
      const { presidente, gerente } = await banco.lojasDoDesenho();
      const [{ id }] = await q(`select id::text as id from sst_texto where tenant_id = $1`, [T]);
      const decidir = (u: AuthUser, decisao: string, unidade: string | null = null) => textos().decidir(u, unidade, banco.centro.id, id, { decisao });
      expect(await recusou(decidir(gerente, 'publicou', banco.centro.id))).toEqual([403, 'NIVEL', 'Quem libera um texto que promete pressa é o presidente.']);
      const r = await decidir(presidente, 'publicou');
      expect(r).toMatchObject({ feito: 'Liberado. Agora volte a Delivery › Marketing e publique: este texto passa.', repetido: false });
      expect(r.loja.itens.some((x) => x.chave === 'moto' && x.gaveta.partes.some((p) => p.titulo === 'O texto que segurei'))).toBe(false);
      expect(await decidir(presidente, 'publicou')).toMatchObject({ feito: 'Já estava decidido.', repetido: true });
      expect(await recusou(decidir(presidente, 'desistiu'))).toEqual([404, 'TEXTO_NAO_ENCONTRADO', 'Este texto não espera mais uma decisão. Abra de novo.']);
      expect((await banco.trilha('texto_decidido'))[0].detalhe).toEqual({ onde: 'campanha', nome: 'Campanha', decisao: 'publicou' });

      const outro = await banco.novo('sst_texto', { tenant_id: T, unidade_id: banco.centro.id, onde: 'cupom', nome: 'Cupom RAPIDO', texto: 'x', trecho: 'x', que: 'atraso', anotado_por_nome: 'Marina' });
      expect((await textos().decidir(gerente, banco.centro.id, banco.centro.id, outro, { decisao: 'desistiu' })).feito).toBe('Saiu da lista. O texto não foi ao ar.');
    });
  });

  it('a outra loja, a outra empresa e quem só lê não gravam nada do dia a dia', async () => {
    const { gerente, gente } = await banco.lojasDoDesenho();
    await banco.loja(T2, 'Loja da vizinha');
    const vizinho = await banco.usuario(T2, 'Outro Presidente', 'presidente', null);
    const { versao } = await ver(gerente, banco.centro, banco.centro.id);
    const [{ id: contagem }] = await q(`select id::text as id from sst_camara where tenant_id = $1`, [T]);
    const [{ id: texto }] = await q(`select id::text as id from sst_texto where tenant_id = $1`, [T]);
    const [{ id: aviso }] = await q(`select id::text as id from sst_mural where tenant_id = $1`, [T]);
    const tudo = (u: AuthUser, unidade: string | null, loja: LojaDoTeste): Array<Promise<unknown>> => [
      tarefas().pedirFoto(u, unidade, loja.id, {}), tarefas().todoDia(u, unidade, loja.id, { ligado: true }), tarefas().vistoria(u, unidade, loja.id, {}),
      mural().publicar(u, unidade, loja.id, { versao, pedido: randomUUID() }), mural().lembrar(u, unidade, loja.id, aviso, {}),
      camara().entraram(u, unidade, loja.id, { quem: [gente.diego], pedido: randomUUID() }), camara().sairam(u, unidade, loja.id, contagem, {}),
      textos().decidir(u, unidade, loja.id, texto, { decisao: 'desistiu' }),
    ];
    const fotografia = async () => (await q(`select (select count(*)::int from tarefa_def where tenant_id = any($1::uuid[])) as t, (select count(*)::int from comunicado where tenant_id = any($1::uuid[])) as m,
      (select count(*)::int from sst_camara) as c, (select count(*)::int from sst_texto where decidido_em is not null) as d, (select count(*)::int from sst_mural where lembrado_em is not null) as l`, [[T, T2]]))[0];
    const antes = await fotografia();
    for (const p of tudo(gerente, banco.centro.id, banco.norte)) expect((await recusou(p))[1]).toBe('LOJA_NAO_ENCONTRADA');
    for (const p of tudo(vizinho, null, banco.centro)) expect((await recusou(p))[1]).toBe('LOJA_NAO_ENCONTRADA');
    for (const p of tudo(suporteDe(gerente), banco.centro.id, banco.centro)) expect((await recusou(p))[0]).toBe(403);
    expect(await fotografia()).toEqual(antes);
  });
}
