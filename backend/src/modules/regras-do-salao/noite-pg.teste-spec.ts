import { randomUUID } from 'node:crypto';
import { AGORA, codigos, HOJE, onde, recusou, SABADO, type BancoDoSalao, type QuemMexe } from './banco-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A NOITE DE SHOW E O CURSO contra o Postgres de verdade, com a Escala só lida; e a linha que desce à loja para o aviso na comanda.

export function provaDaNoite(banco: BancoDoSalao): void {
  const { q, T, T2 } = banco;

  describe('a noite de show', () => {
    let quem: QuemMexe;
    const noite = (id: string, u = quem.gerente, loja = banco.centro): Promise<any> => banco.porta.noite(u, onde(u), id, { lojaId: loja.id });
    const curso = (pessoaId: string, dia = '2026-08-10', u = quem.gerente, loja = banco.centro): Promise<any> =>
      banco.porta.anotarCurso(u, onde(u), pessoaId, { lojaId: loja.id, id: randomUUID(), dia });
    const asFaltas = (g: any) => g.faltam.map((f: any) => [f.tipo, f.nome, f.porque]);
    /** O que está na Escala, para conferir que nada daqui mexe nela. */
    const aEscala = () => q(`select md5(coalesce(string_agg(e::text, '|' order by e.id), '')) as h, count(*)::int as n from escala_alocacao e where e.tenant_id = $1`, [T]);

    beforeEach(async () => {
      quem = await banco.quemMexe();
      await banco.contar(quem.gerente, banco.centro);
    });

    it('sem música ao vivo não há show a marcar; com ela, um por dia e por loja, dentro do horário aberto', async () => {
      await banco.contar(quem.presidente, banco.norte, { musica: false });
      expect((await recusou(() => banco.show(quem.presidente, banco.norte)))[1]).toBe('SEM_MUSICA');
      const g = await banco.show(quem.gerente, banco.centro);
      expect(g).toMatchObject({ dia: SABADO, tocaDe: '20:00', fecha: '01:00', couvert: 1200, versao: 1, passou: false, baixarSom: '22:00', lotacao: 120 });
      expect(g.varanda).toEqual({ recolher: '00:45', lei: expect.stringContaining('entre 1h e 5h') });
      expect((await recusou(() => banco.show(quem.gerente, banco.centro)))[1]).toBe('NOITE_REPETIDA');
      const dia = '2027-01-30';
      expect(await recusou(() => banco.show(quem.gerente, banco.centro, dia, { tocaAte: '02:00' }))).toEqual([400, 'HORAS_NAO_BATEM', expect.stringContaining('horário aberto')]);
      // O show que começa depois da meia-noite cabe na casa que fecha às 03:00.
      expect(await banco.show(quem.gerente, banco.centro, dia, { tocaDe: '00:30', tocaAte: '02:30', fecha: '03:00' })).toMatchObject({ tocaDe: '00:30' });
      expect((await recusou(() => banco.show(quem.gerente, banco.centro, '2026-12-01')))[1]).toBe('DIA_FORA');
      // A mesma tentativa é uma noite só.
      const id = randomUUID();
      await banco.show(quem.gerente, banco.centro, '2027-02-06', { id });
      expect(await banco.show(quem.gerente, banco.centro, '2027-02-06', { id })).toMatchObject({ id, versao: 1 });
      expect((await recusou(() => banco.show(quem.gerente, banco.centro, '2027-02-13', { id })))[1]).toBe('PEDIDO_USADO');
    });

    it('a hora sem ninguém com o curso aparece, e a troca de turno é só uma sugestão: a Escala não muda', async () => {
      const { id } = await banco.show(quem.gerente, banco.centro);
      expect(asFaltas(await noite(id))).toEqual([
        ['couvert', 'Placa do couvert na entrada', 'Sem o valor avisado antes, o cliente pode não pagar'],
        ['curso', 'Alguém com o curso, das 18:00 à 01:00', 'Ninguém está na escala desta noite ainda'],
        ['porta', 'Quem conta as pessoas na porta', 'A licença diz 120 pessoas'],
      ]);
      const [ana, bia, caio, davi] = [await banco.pessoa(T, 'Ana', banco.centro), await banco.pessoa(T, 'Bia', banco.centro), await banco.pessoa(T, 'Caio', banco.centro), await banco.pessoa(T, 'Davi', banco.centro)];
      for (const p of [ana, bia]) await banco.naEscala(p, banco.centro, SABADO, '18:00', '22:00');
      for (const p of [caio, davi]) await banco.naEscala(p, banco.centro, SABADO, '22:00', '01:00');
      // O turno que faltou, o da outra loja e o da véspera que acaba antes de abrir não contam.
      await banco.naEscala(await banco.pessoa(T, 'Eva', banco.centro), banco.centro, SABADO, '22:00', '01:00', 'falta_injustificada');
      await curso(ana);
      await curso(bia);
      await banco.foto(quem.gerente, banco.centro, 'couvert');
      const antes = await aEscala();
      const g = await noite(id);
      expect(asFaltas(g)).toEqual([['curso', 'Alguém com o curso, das 22:00 à 01:00', 'Trocar Ana com Caio resolve'], ['porta', 'Quem conta as pessoas na porta', 'A licença diz 120 pessoas']]);
      expect(g.troca).toEqual({ a: { nome: 'Ana', de: '18:00 às 22:00', para: '22:00 às 01:00' }, b: { nome: 'Caio', de: '22:00 às 01:00', para: '18:00 às 22:00' } });
      expect(g.turnos.map((t: any) => [t.horas, t.quem.map((p: any) => [p.nome, p.comOCurso])])).toEqual([
        ['18:00 às 22:00', [['Ana', true], ['Bia', true]]], ['22:00 às 01:00', [['Caio', false], ['Davi', false]]],
      ]);
      expect(await aEscala()).toEqual(antes);
      // Com o curso de quem fecha, nada falta nele.
      await curso(davi);
      expect((await noite(id)).faltam.map((f: any) => f.tipo)).toEqual(['porta']);
    });

    it('o curso vale 12 meses contados até a noite, e no Rio ele não é pedido', async () => {
      const { id } = await banco.show(quem.gerente, banco.centro);
      const ana = await banco.pessoa(T, 'Ana', banco.centro);
      await banco.naEscala(ana, banco.centro, SABADO, '18:00', '01:00');
      await curso(ana, '2026-01-20'); // em dia hoje, vencido no sábado
      expect(await banco.porta.pessoa(quem.gerente, onde(quem.gerente), ana, { lojaId: banco.centro.id })).toMatchObject({ situacao: 'perto', curso: { vence: '2027-01-20', porNome: 'Gil Gerente' } });
      expect((await noite(id)).faltam.map((f: any) => f.tipo)).toContain('curso');
      await curso(ana, '2027-01-18');
      expect((await noite(id)).faltam.map((f: any) => f.tipo)).not.toContain('curso');

      await banco.contar(quem.presidente, banco.norte);
      const noRio = await banco.show(quem.presidente, banco.norte);
      expect(noRio).toMatchObject({ curso: null, turnos: [], faltam: [{ tipo: 'couvert' }, { tipo: 'porta' }] });
      expect((await noite(id)).curso).toMatchObject({ lei: expect.stringContaining('uma vez por ano') });
    });

    it('a regra do curso sem conferência nova não conta como falta: a tela diz que a DMS está conferindo', async () => {
      const { id } = await banco.show(quem.gerente, banco.centro);
      await q(`update vencimento_regra set conferida_em = '2026-06-01' where tipo = 'salao_curso'`);
      const g = await noite(id);
      expect(g.curso).toBe('conferindo');
      expect(g.faltam.map((f: any) => f.tipo)).not.toContain('curso');
    });

    it('quem conta na porta, a mudança das horas e a tela velha', async () => {
      const { id } = await banco.show(quem.gerente, banco.centro);
      const ana = await banco.pessoa(T, 'Ana', banco.centro);
      const deFora = await banco.pessoa(T, 'Nilo', banco.norte);
      const naPorta = (pessoaId: string | null, versao: number) => banco.porta.naPorta(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id, pessoaId, versao });
      expect(await naPorta(ana, 1)).toMatchObject({ versao: 2, naPorta: { id: ana, nome: 'Ana' } });
      expect(await naPorta(ana, 1)).toMatchObject({ versao: 2 }); // o mesmo toque
      expect((await recusou(naPorta(null, 1)))[1]).toBe('MUDOU_NO_MEIO');
      expect((await recusou(naPorta(deFora, 2)))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      // Quem é de outra loja, mas foi escalado nesta, pode.
      await banco.naEscala(deFora, banco.centro, SABADO, '18:00', '23:00');
      expect(await naPorta(deFora, 2)).toMatchObject({ naPorta: { nome: 'Nilo' } });
      const mudar = (o: object) => banco.porta.mudarNoite(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id, tocaDe: '21:00', tocaAte: '23:30', abre: '18:00', fecha: '01:00', couvert: null, versao: 3, ...o });
      expect(await mudar({})).toMatchObject({ tocaDe: '21:00', couvert: null, versao: 4 });
      expect(await mudar({})).toMatchObject({ versao: 4 });
      expect((await recusou(mudar({ couvert: 900 })))[1]).toBe('MUDOU_NO_MEIO');
      // A pessoa que sai do cadastro não derruba a noite.
      await q(`update colaborador set deleted_at = now() where id = $1`, [deFora]);
      expect((await noite(id)).naPorta).toMatchObject({ nome: 'Quem já saiu da loja' });
    });

    it('desmarcar abre a vaga do dia; "não teve show" só depois que a noite chega', async () => {
      const { id } = await banco.show(quem.gerente, banco.centro);
      const desmarcar = (qual: string, naoTeve: boolean, versao = 1) => banco.porta.desmarcar(quem.gerente, onde(quem.gerente), qual, { lojaId: banco.centro.id, naoTeve, versao });
      expect((await recusou(desmarcar(id, true)))[1]).toBe('NOITE_NO_FUTURO');
      expect(await desmarcar(id, false)).toEqual({ feito: true });
      expect(await desmarcar(id, false)).toEqual({ feito: true });
      expect((await recusou(noite(id)))[1]).toBe('NOITE_NAO_ENCONTRADA');
      const outra = await banco.show(quem.gerente, banco.centro);
      // À 01:30 da madrugada ainda é a noite de sábado.
      jest.setSystemTime(new Date('2027-01-24T04:30:00Z'));
      expect(((await banco.porta.aba(quem.gerente, onde(quem.gerente), {})) as any).noites).toMatchObject([{ id: outra.id, dia: SABADO, chegando: true }]);
      expect(await desmarcar(outra.id, true)).toEqual({ feito: true });
      jest.setSystemTime(new Date('2027-01-25T13:00:00Z'));
      const a: any = await banco.porta.aba(quem.gerente, onde(quem.gerente), {});
      expect([a.noites, a.passadas]).toEqual([[], [{ id: outra.id, lojaId: banco.centro.id, loja: 'Loja Centro', dia: SABADO, naoTeve: true }]]);
    });

    it('a aba mostra o que falta na véspera, ou dois dias antes, como a loja escolheu', async () => {
      await banco.show(quem.gerente, banco.centro, '2027-01-21');
      const chegando = async () => ((await banco.porta.aba(quem.presidente, null, {})) as any).noites.map((n: any) => [n.loja, n.dia, n.chegando, n.faltam.length]);
      expect(await chegando()).toEqual([['Loja Centro', '2027-01-21', false, 3]]);
      await banco.porta.mudarAjustes(quem.presidente, null, { lojaId: banco.centro.id, versao: 1, listaDaNoite: 'dois_dias' });
      expect(await chegando()).toEqual([['Loja Centro', '2027-01-21', true, 3]]);
    });

    it('o curso: o dia que não chegou, a pessoa de fora, desfazer, e dois ao mesmo tempo', async () => {
      const ana = await banco.pessoa(T, 'Ana', banco.centro);
      const daOutra = await banco.pessoa(T2, 'Xica', null);
      expect((await recusou(curso(ana, '2027-01-20')))[1]).toBe('DIA_FORA');
      expect((await recusou(curso(daOutra)))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      expect((await recusou(curso(await banco.pessoa(T, 'Nilo', banco.norte))))[1]).toBe('PESSOA_NAO_ENCONTRADA');
      const r = await banco.juntasNoSalao(() => curso(ana), () => curso(ana));
      expect(codigos(r)).toEqual(['feito', 'feito']);
      expect(await q(`select count(*)::int as n from salao_curso where colaborador_id = $1`, [ana])).toEqual([{ n: 1 }]);
      const p = await curso(ana, '2026-09-01');
      expect(p).toMatchObject({ situacao: 'ok', curso: { dia: '2026-09-01', vence: '2027-09-01' } });
      const desfazer = (id: string) => banco.porta.desfazerCurso(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id });
      expect(await desfazer(p.curso.id)).toMatchObject({ curso: { dia: '2026-08-10' } });
      expect(await desfazer(p.curso.id)).toMatchObject({ curso: { dia: '2026-08-10' } });
      expect((await recusou(desfazer(randomUUID())))[1]).toBe('CURSO_NAO_ENCONTRADO');
      // Só a data entra na trilha.
      expect((await banco.trilhaDaqui('curso'))[0].detalhe).toEqual({ pessoa: 'Ana', dia: '2026-09-01' });
    });

    it('o curso de quem saiu sai com o prazo do exame e dos treinos; o de quem trabalha fica', async () => {
      const [ana, bia, caio] = [await banco.pessoa(T, 'Ana', banco.centro), await banco.pessoa(T, 'Bia', banco.centro), await banco.pessoa(T, 'Caio', banco.centro)];
      for (const p of [ana, bia, caio]) await curso(p);
      await q(`update colaborador set status = 'desligado', desligamento_data = '2022-01-18' where id = $1`, [ana]);
      await q(`update colaborador set status = 'desligado', desligamento_data = '2022-01-20' where id = $1`, [bia]);
      // O prazo é contado do dia que a prova diz, nunca do dia em que ela roda.
      expect(await banco.rotina.tirarCursosAntigos(AGORA, T)).toEqual({ pessoas: 1 });
      expect((await q(`select c.nome from salao_curso x join colaborador c on c.id = x.colaborador_id where x.tenant_id = $1 order by 1`, [T])).map((l) => l.nome)).toEqual(['Bia', 'Caio']);
      expect((await banco.trilhaDaqui('expurgo'))[0].detalhe).toEqual({ pessoas: 1 });
      expect(await banco.rotina.tirarCursosAntigos(AGORA, T)).toEqual({ pessoas: 0 });
    });
  });

  describe('a linha que desce à loja', () => {
    let quem: QuemMexe;
    beforeEach(async () => {
      quem = await banco.quemMexe();
    });

    it('nasce com as respostas da loja, com a regra do lugar dela e o último dia em que vale; a noite marcada entra, e sai quando é desmarcada', async () => {
      expect(await banco.desceu(banco.centro)).toBeNull();
      await banco.contar(quem.gerente, banco.centro);
      const d = await banco.desceu(banco.centro);
      expect(d).toMatchObject({ ligado: true, produtos: {}, noites: [] });
      expect(Object.keys(d.regras).sort()).toEqual(['balcao', 'couvert', 'minima', 'multa']);
      expect(d.regras.minima).toEqual({ titulo: 'Consumação mínima não pode ser cobrada', texto: expect.stringContaining('estado de São Paulo'), ate: '2027-06-28' });
      const { id } = await banco.show(quem.gerente, banco.centro);
      await banco.show(quem.gerente, banco.centro, HOJE);
      expect((await banco.desceu(banco.centro)).noites).toEqual([HOJE, SABADO]);
      await banco.porta.desmarcar(quem.gerente, onde(quem.gerente), id, { lojaId: banco.centro.id, naoTeve: false, versao: 1 });
      expect((await banco.desceu(banco.centro)).noites).toEqual([HOJE]);
      expect(await banco.desceu(banco.norte)).toBeNull();
    });

    it('a volta da nuvem refaz a linha quando a DMS confere a regra de novo, sem ninguém mexer nos ajustes; sem mudança, não a toca', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const antes = await banco.desceu(banco.centro);
      expect(await banco.rotina.derivarTodas(T)).toEqual({ mudaram: 0, falharam: 0 });
      expect((await banco.desceu(banco.centro)).em).toEqual(antes.em);
      await q(`update vencimento_regra set conferida_em = '2027-01-15' where tipo = 'cobranca_couvert'`);
      expect(await banco.rotina.derivarTodas(T)).toEqual({ mudaram: 1, falharam: 0 });
      const depois = await banco.desceu(banco.centro);
      expect([depois.regras.couvert.ate, depois.regras.multa.ate]).toEqual(['2027-07-14', '2027-06-28']);
      expect(depois.em > antes.em).toBe(true);
      // A regra que passou dos 180 dias sai da linha, e o aviso dela para.
      jest.setSystemTime(new Date('2027-07-01T13:00:00Z'));
      await banco.rotina.derivarTodas(T);
      expect(Object.keys((await banco.desceu(banco.centro)).regras)).toEqual(['couvert']);
    });

    it('desligada a chave, a linha diz "desligado" em toda loja que a tinha; ligada de novo, volta', async () => {
      await banco.contar(quem.gerente, banco.centro);
      delete process.env.REGRAS_DO_SALAO;
      try {
        expect(await banco.rotina.derivarTodas(T)).toEqual({ mudaram: 1, falharam: 0 });
        expect(await banco.desceu(banco.centro)).toMatchObject({ ligado: false, regras: {}, produtos: {}, noites: [] });
        expect(await banco.rotina.derivarTodas(T)).toEqual({ mudaram: 0, falharam: 0 });
      } finally {
        process.env.REGRAS_DO_SALAO = '1';
      }
      expect(await banco.rotina.derivarTodas(T)).toEqual({ mudaram: 1, falharam: 0 });
      expect((await banco.desceu(banco.centro)).ligado).toBe(true);
    });

    it('os ajustes: só o presidente muda, só o que veio muda, e desligar o aviso desce na hora', async () => {
      await banco.contar(quem.gerente, banco.centro);
      const ler = (u = quem.gerente): Promise<any> => banco.porta.lerAjustes(u, onde(u), {});
      expect(await ler()).toMatchObject({
        loja: { nome: 'Loja Centro' }, podeMudar: false, temVaranda: true, lojaSemAviso: null, versao: 1,
        fotoMeses: 3, avisarPreco: true, avisarNaComanda: true, listaDaNoite: 'vespera', baixarSom: '22:00', recolherVaranda: '00:45',
      });
      const mudar = (o: object, u = quem.presidente) => banco.porta.mudarAjustes(u, onde(u), { lojaId: banco.centro.id, versao: 1, ...o });
      expect((await recusou(() => mudar({ avisarNaComanda: false }, quem.gerente)))[1]).toBe('SO_PRESIDENTE');
      expect((await recusou(() => mudar({ fotoMeses: 4 })))[0]).toBe(400);
      expect(await mudar({ avisarNaComanda: false, baixarSom: '21:00' })).toMatchObject({ avisarNaComanda: false, baixarSom: '21:00', fotoMeses: 3, versao: 2 });
      expect(await banco.desceu(banco.centro)).toMatchObject({ ligado: false });
      expect((await banco.trilhaDaqui('ajustes'))[0].detalhe).toEqual({ de: { avisarNaComanda: true, baixarSom: '22:00' }, para: { avisarNaComanda: false, baixarSom: '21:00' } });
      const [status, code] = await recusou(() => mudar({ fotoMeses: 6 }));
      expect([status, code]).toEqual([409, 'MUDOU']);
      // O que já está como se pede não é mudança, mesmo com a versão velha.
      expect(await mudar({ avisarNaComanda: false })).toMatchObject({ versao: 2 });
    });
  });
}
