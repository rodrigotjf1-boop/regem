import { FOTO, HOJE, LojaDoFiscal, abrirALoja, codigo, em, outraFoto, pararORelogio, soltarORelogio, umPapel } from './a-loja-do-fiscal.teste-spec';
import type { CasoAberto, ListaDoPresidente } from './casos-leitura.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "JÁ ENTREGUEI", A DECISÃO E O DESFAZER, com o banco (QF-14): a conta só para com o protocolo, cada passo vale uma vez, e desfazer devolve o caso e o papel
// de Vencimentos exatamente como estavam.

export function provaDasRespostas(url: () => string): void {
  describe('já entreguei, a decisão e o desfazer', () => {
    let l: LojaDoFiscal;
    const abrir = (id: string, agora?: Date): Promise<CasoAberto> => l.casos.abrir(l.sergio, null, id, agora);
    const naLista = async (id: string, agora?: Date) => ((await l.casos.listar(l.sergio, null, {}, agora)) as ListaDoPresidente).itens.find((i) => i.id === id)!;
    /** Com o carimbo do banco no "hoje" da história: a gaveta diz o dia e a hora de cada passo. */
    const hoje = <R>(fn: () => Promise<R>): Promise<R> => l.noDia(HOJE, fn);
    /** Um auto da Vigilância que chegou em 01/04 com 15 dias: o último é 16/04, e o seguro, 09/04. */
    const novo = (o: Record<string, unknown> = {}) => l.guardar({ chegou: '2027-04-01', numero: '5/2027', multa: 420_000, ...o } as any);
    const entregar = (id: string, versao: number, o: Record<string, unknown> = {}, arquivo?: any, agora?: Date, quem = l.sergio) =>
      l.respostas.protocolo(quem, null, id, { versao, dia: '2027-04-08', numero: 'P-100', quem: 'advogado', ...o } as any, arquivo, agora);
    const decidir = (id: string, versao: number, o: Record<string, unknown>, arquivo?: any, agora?: Date) => l.respostas.decisao(l.sergio, null, id, { versao, dia: '2027-04-08', ...o } as any, arquivo, agora);
    const desfazer = (id: string, versao: number) => l.respostas.desfazer(l.sergio, null, id, versao);
    /** O caso e o papel como estão, sem o que só conta quantas vezes mudaram. */
    const retrato = async (g: { id: string; papelId: string }) => {
      const { versao: _v, passos: _p, atualizado_em: _a, ...caso } = await l.caso(g.id);
      const { atualizado_em: _b, ...papel } = await l.papel(g.papelId);
      return { caso, papel };
    };

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    describe('já entreguei', () => {
      it('com o protocolo a conta para, aqui e em Vencimentos, e a foto do comprovante fica', async () => {
        const g = await novo();
        expect(await naLista(g.id)).toMatchObject({ situacao: 'urgente', ultimo: '16/04', seguro: '09/04' });
        expect(await hoje(() => entregar(g.id, 2, { numero: '  P 100 ' }, { buffer: FOTO, originalname: 'c.png' }))).toEqual({ id: g.id, versao: 3 });
        expect(await l.papel(g.papelId)).toMatchObject({ encerrado_como: 'defesa', encerrado_dia: '2027-04-08', encerrado_protocolo: 'P 100', encerrado_por_nome: 'Sérgio Lima', vence_em: '2027-04-16', folga_dias: 7 });
        const a = await abrir(g.id);
        expect([a.situacao, a.topo.titulo, a.topo.texto, a.prazo, a.lei, a.antesDePagar, a.recado, a.acoes]).toEqual([
          'espera', 'Esperando a decisão', 'A defesa foi entregue em quinta, 08/04, com o protocolo P 100.', [], null, null, null, ['decisao', 'ponto', 'desfazer'],
        ]);
        expect(a.fotos).toEqual([{ id: expect.any(String), nome: 'O comprovante da entrega, 08/04 às 10:20' }]);
        expect(a.historia.pop()).toEqual({ quando: '08/04, 10:20', texto: 'Dr. Reis entregou a defesa, com o protocolo P 100' });
        // Um mês depois, a pergunta ainda é a decisão, e não o prazo.
        expect(await naLista(g.id, em('2027-05-10'))).toMatchObject({ situacao: 'espera', ultimo: 'Entregue em 08/04', seguro: null });
        expect((await abrir(g.id, em('2027-05-10'))).topo.titulo).toBe('Esperando a decisão há 32 dias');
      });

      it('dois toques ao mesmo tempo valem um, com um comprovante só', async () => {
        const g = await novo();
        const foto = outraFoto();
        const r = await l.juntas([`select 1 from vencimento_papel where id = $1 for update`, [g.papelId]], () => entregar(g.id, 2, {}, foto), () => entregar(g.id, 2, {}, foto));
        expect(r).toEqual([{ status: 'fulfilled', value: { id: g.id, versao: 3 } }, { status: 'fulfilled', value: { id: g.id, versao: 3 } }]);
        expect([(await l.eventos(g.id)).filter((e) => e.tipo === 'entregou').length, (await l.fotosDe('caso_id', g.id)).length]).toEqual([1, 1]);
        // A foto que se perdeu no primeiro toque entra no segundo, e o passo não se repete.
        expect(await entregar(g.id, 2, {}, outraFoto())).toEqual({ id: g.id, versao: 3 });
        expect([(await l.eventos(g.id)).filter((e) => e.tipo === 'entregou').length, (await l.fotosDe('caso_id', g.id)).length]).toEqual([1, 2]);
      });

      it('duas pessoas, com números diferentes, ao mesmo tempo: vale a primeira, e a outra é avisada', async () => {
        const g = await novo();
        const r = await l.juntas([`select 1 from vencimento_papel where id = $1 for update`, [g.papelId]], () => entregar(g.id, 2, { numero: 'A-1' }), () => entregar(g.id, 2, { numero: 'B-2' }, undefined, undefined, l.sonia));
        const recusado = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
        expect([r.filter((x) => x.status === 'fulfilled').length, recusado.reason]).toEqual([1, expect.objectContaining(codigo('MUDOU', { versao: 3 }))]);
        expect(['A-1', 'B-2']).toContain((await l.papel(g.papelId)).encerrado_protocolo);
        expect((await l.eventos(g.id)).filter((e) => e.tipo === 'entregou').length).toBe(1);
      });

      it('"não me deram número" é dito por quem entregou; a multa paga encerra na hora', async () => {
        const g = await novo();
        await hoje(() => entregar(g.id, 2, { numero: undefined, semNumero: true, quem: 'loja' }));
        const a = await abrir(g.id);
        expect([a.topo.texto, a.historia.pop()!.texto]).toEqual(['A defesa foi entregue em quinta, 08/04, sem número de protocolo.', 'A loja entregou a defesa, sem número de protocolo']);
        const paga = await novo();
        await hoje(() => entregar(paga.id, 2, { como: 'multa', numero: undefined, quem: undefined, dia: '2027-04-07' }));
        const b = await abrir(paga.id);
        expect([b.situacao, b.topo.texto, b.nome, b.acoes, b.historia.pop()]).toEqual(['fim', 'A multa foi paga em quarta, 07/04.', 'Encerrado', ['desfazer'], { quando: '07/04', texto: 'A multa foi paga. Anotado em 08/04' }]);
        expect((await l.papel(paga.papelId)).encerrado_como).toBe('multa');
      });

      it('recusa o que falta ou não cabe, sem mudar nada', async () => {
        const g = await novo({ tipo: 'informacao', multa: undefined });
        const antes = await retrato(g);
        const recusas: [Record<string, unknown>, string][] = [
          [{ numero: undefined }, 'DIGA_O_PROTOCOLO'], [{ numero: '   ' }, 'DIGA_O_PROTOCOLO'], [{ semNumero: true }, 'UM_OU_OUTRO'], [{ quem: undefined }, 'DIGA_QUEM_ENTREGOU'],
          [{ como: 'multa' }, 'MULTA_NAO_SE_ENTREGA'], [{ como: 'multa', numero: undefined, quem: undefined }, 'MULTA_SO_NO_AUTO'],
          [{ dia: '2027-04-09' }, 'DIA_A_FRENTE'], [{ dia: '2027-03-31' }, 'ANTES_DE_CHEGAR'],
        ];
        for (const [o, code] of recusas) await expect(entregar(g.id, 2, o)).rejects.toMatchObject(codigo(code));
        await expect(entregar(g.id, 1)).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));
        await expect(entregar(g.id, 2, {}, { buffer: Buffer.from('não é foto'), originalname: 'x.png' })).rejects.toMatchObject(codigo('NAO_E_FOTO'));
        await expect(l.respostas.protocolo(l.marina, l.CENTRO, g.id, { versao: 2, dia: '2027-04-08', numero: 'P', quem: 'loja' }, undefined)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(l.respostas.protocolo(l.vizinha, null, g.id, { versao: 2, dia: '2027-04-08', numero: 'P', quem: 'loja' }, undefined)).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
        expect([await retrato(g), await l.fotosDe('caso_id', g.id)]).toEqual([antes, []]);
        // Quem já entregou não entrega de novo; e o papel na caixa se confere antes.
        await entregar(g.id, 2);
        await expect(entregar(g.id, 3, { numero: 'P-200' })).rejects.toMatchObject(codigo('JA_ENTREGUE'));
        const { id } = await l.papeis.mandar(l.sergio, null, { recebidoDia: '2027-04-08', lojaId: l.CENTRO }, [umPapel()]);
        await expect(entregar(id!, 1)).rejects.toMatchObject(codigo('FALTA_CONFERIR'));
      });
    });

    describe('chegou a decisão', () => {
      /** Um papel já entregue: a versão é a 3. */
      const entregue = async (o: Record<string, unknown> = {}) => {
        const g = await novo(o);
        await entregar(g.id, 2);
        return g;
      };

      it('aceita: o caso encerra, com o papel da decisão guardado', async () => {
        const g = await entregue();
        expect(await hoje(() => decidir(g.id, 3, { como: 'aceita' }, outraFoto()))).toEqual({ id: g.id, versao: 4 });
        const a = await abrir(g.id);
        expect([a.situacao, a.topo.texto, a.acoes, a.fotos.map((f) => f.nome.split(',')[0]), a.historia.pop()!.texto]).toEqual(['fim', 'A defesa foi aceita em quinta, 08/04.', ['desfazer'], ['O papel da decisão'], 'A defesa foi aceita']);
        expect(await l.papel(g.papelId)).toMatchObject({ encerrado_como: 'defesa', encerrado_protocolo: 'P-100' });
      });

      it('a multa que ficou: sem prazo encerra com o valor; com prazo para recorrer, volta a correr', async () => {
        const g = await entregue();
        await hoje(() => decidir(g.id, 3, { como: 'multa', valor: 210_000, prazoComo: 'sem' }));
        const a = await abrir(g.id);
        expect([a.situacao, a.topo.texto, a.historia.pop()!.texto]).toEqual(['fim', 'A multa ficou, de R$ 2.100,00. A decisão chegou em quinta, 08/04.', 'A multa ficou, de R$ 2.100,00']);

        const r = await entregue();
        expect(await hoje(() => decidir(r.id, 3, { como: 'multa', valor: 210_000, prazoComo: 'dias', prazoQuantos: 30 }))).toEqual({ id: r.id, versao: 4 });
        // 30 dias contados da decisão: sábado, 08/05. Cinco dias antes é segunda, 03/05.
        expect(await naLista(r.id)).toMatchObject({ situacao: 'corre', chegou: '08/04', ultimo: '08/05', seguro: '03/05' });
        expect(await l.papel(r.papelId)).toMatchObject({ vence_em: '2027-05-08', folga_dias: 5, encerrado_em: null, encerrado_como: null, encerrado_dia: null, encerrado_protocolo: null });
        const b = await abrir(r.id);
        expect([b.campos.multa, b.acoes, b.historia.pop()!.texto]).toEqual([210_000, ['protocolo', 'ponto', 'editar', 'desfazer'], 'A multa ficou, de R$ 2.100,00, e abriu o prazo do recurso']);
      });

      it('pediram mais papéis: o prazo novo é o do papel que chegou agora', async () => {
        const g = await entregue({ hora: '14:40' });
        await hoje(() => decidir(g.id, 3, { como: 'mais_papeis', prazoComo: 'dias_uteis', prazoQuantos: 5 }));
        // 5 dias úteis depois de 08/04: quinta, 15/04. O dia seguro cai no sábado e volta para sexta, 09/04.
        expect(await naLista(g.id)).toMatchObject({ situacao: 'urgente', ultimo: '15/04', seguro: '09/04' });
        const a = await abrir(g.id);
        expect([a.campos.recebidoDia, a.campos.recebidoHora, a.campos.multa, a.historia.pop()!.texto]).toEqual(['2027-04-08', null, 420_000, 'O órgão pediu mais papéis, e abriu um prazo novo']);
        expect((await l.caso(g.id)).rodada).toBe(1);
        // E a resposta nova é entregue como a primeira.
        expect(await entregar(g.id, 4, { numero: 'P-200' })).toEqual({ id: g.id, versao: 5 });
        expect((await abrir(g.id)).topo.texto).toBe('A defesa foi entregue em quinta, 08/04, com o protocolo P-200.');
      });

      it('dois toques ao mesmo tempo valem um; outro prazo não é o mesmo toque', async () => {
        const g = await entregue();
        const pedir = () => decidir(g.id, 3, { como: 'mais_papeis', prazoComo: 'dias', prazoQuantos: 10 });
        const r = await l.juntas([`select 1 from vencimento_papel where id = $1 for update`, [g.papelId]], pedir, pedir);
        expect(r.map((x) => (x as any).value)).toEqual([{ id: g.id, versao: 4 }, { id: g.id, versao: 4 }]);
        expect([(await l.caso(g.id)).rodada, (await l.eventos(g.id)).filter((e) => e.tipo === 'decidiu').length]).toEqual([1, 1]);
        await expect(decidir(g.id, 3, { como: 'mais_papeis', prazoComo: 'dias', prazoQuantos: 20 })).rejects.toMatchObject(codigo('MUDOU', { versao: 4 }));
      });

      it('recusa o que falta ou não cabe, sem mudar nada', async () => {
        const antesDaHora = await novo();
        await expect(decidir(antesDaHora.id, 2, { como: 'aceita' })).rejects.toMatchObject(codigo('FALTA_ENTREGAR'));
        const g = await entregue();
        const antes = await retrato(g);
        const recusas: [Record<string, unknown>, string][] = [
          [{ como: 'aceita', prazoComo: 'dias', prazoQuantos: 5 }, 'ACEITA_NAO_TEM_PRAZO'], [{ como: 'aceita', valor: 100 }, 'VALOR_SO_NA_MULTA'],
          [{ como: 'mais_papeis' }, 'PRAZO_INCOMPLETO'], [{ como: 'multa', prazoComo: 'dias' }, 'PRAZO_INCOMPLETO'], [{ como: 'multa', prazoComo: 'data', prazoAte: '2027-04-07' }, 'PRAZO_ANTES'],
          [{ como: 'aceita', dia: '2027-04-09' }, 'DIA_A_FRENTE'], [{ como: 'aceita', dia: '2027-04-07' }, 'ANTES_DA_ENTREGA'],
        ];
        for (const [o, code] of recusas) await expect(decidir(g.id, 3, o)).rejects.toMatchObject(codigo(code));
        expect(await retrato(g)).toEqual(antes);
        await decidir(g.id, 3, { como: 'aceita' });
        await expect(decidir(g.id, 4, { como: 'multa' })).rejects.toMatchObject(codigo('JA_ENCERRADO'));
      });
    });

    describe('desfazer', () => {
      it('volta cada passo, um por vez, até o começo, exatamente como estava', async () => {
        const g = await novo({ hora: '14:40', quando: em('2027-04-01', '14:45') });
        const doComeco = await retrato(g);
        const as = <R>(hora: string, fn: () => Promise<R>): Promise<R> => l.noDia(em('2027-04-08', hora), fn);
        await as('11:00', () => entregar(g.id, 2, {}, outraFoto()));
        const entregue = await retrato(g);
        await as('11:10', () => decidir(g.id, 3, { como: 'mais_papeis', prazoComo: 'dias', prazoQuantos: 20 }));
        const prazoNovo = await retrato(g);
        await as('11:20', () => entregar(g.id, 4, { numero: 'P-200', quem: 'contadora' }));
        const entregueDeNovo = await retrato(g);
        await as('11:30', () => decidir(g.id, 5, { como: 'multa', valor: 100_000 }));
        expect((await naLista(g.id)).situacao).toBe('fim');

        expect(await as('11:40', () => desfazer(g.id, 6))).toEqual({ id: g.id, versao: 7 });
        expect(await retrato(g)).toEqual(entregueDeNovo);
        await as('11:50', () => desfazer(g.id, 7));
        expect(await retrato(g)).toEqual(prazoNovo);
        await as('12:00', () => desfazer(g.id, 8));
        expect(await retrato(g)).toEqual(entregue);
        await as('12:10', () => desfazer(g.id, 9));
        expect(await retrato(g)).toEqual(doComeco);
        expect(await naLista(g.id)).toMatchObject({ situacao: 'urgente', chegou: '01/04', ultimo: '16/04', seguro: '09/04' });
        await expect(desfazer(g.id, 10)).rejects.toMatchObject(codigo('NADA_A_DESFAZER'));
        // A foto do comprovante fica, e a história não volta atrás.
        expect((await l.fotosDe('caso_id', g.id)).length).toBe(1);
        const contou = (await abrir(g.id)).historia.filter((h) => h.quando.startsWith('08/04, 1')).map((h) => `${h.quando.slice(7)} ${h.texto}`);
        expect(contou).toEqual([
          '11:00 Dr. Reis entregou a defesa, com o protocolo P-100', '11:10 O órgão pediu mais papéis, e abriu um prazo novo', '11:20 Rita entregou a defesa, com o protocolo P-200',
          '11:30 A multa ficou, de R$ 1.000,00', '11:40 Você desfez a decisão', '11:50 Você desfez a entrega', '12:00 Você desfez a decisão', '12:10 Você desfez a entrega',
        ]);
      });

      it('dois toques ao mesmo tempo voltam um passo só', async () => {
        const g = await novo();
        await entregar(g.id, 2);
        await decidir(g.id, 3, { como: 'aceita' });
        const r = await l.juntas([`select 1 from vencimento_papel where id = $1 for update`, [g.papelId]], () => desfazer(g.id, 4), () => desfazer(g.id, 4));
        expect(r.map((x) => (x as any).value)).toEqual([{ id: g.id, versao: 5 }, { id: g.id, versao: 5 }]);
        expect((await abrir(g.id)).situacao).toBe('espera');
      });

      it('depois de desfazer, corrigir e entregar de novo vale o que está escrito agora', async () => {
        const g = await novo();
        await entregar(g.id, 2);
        await desfazer(g.id, 3);
        await l.papeis.editar(l.sergio, null, g.id, { versao: 4, prazoComo: 'dias', prazoQuantos: 30 });
        await entregar(g.id, 5, { numero: 'P-300' });
        expect(await l.papel(g.papelId)).toMatchObject({ vence_em: '2027-05-01', encerrado_protocolo: 'P-300' });
        await expect(l.papeis.editar(l.sergio, null, g.id, { versao: 6, prazoComo: 'dias', prazoQuantos: 10 })).rejects.toMatchObject(codigo('JA_ENTREGUE'));
      });

      it('com a ficha do leitor, a data e a conta que a ficha mostra também voltam', async () => {
        const g = await l.peloLeitor();
        const { versao } = await abrir(g.id);
        const antes = await retrato(g);
        expect(antes.papel.datas.map((d: any) => [d.chave, d.dia, d.decide])).toEqual([['defesa', '2027-01-05', true], ['desconto', '2027-01-10', false]]);
        await entregar(g.id, versao);
        const entregue = await retrato(g);
        await decidir(g.id, versao + 1, { como: 'mais_papeis', prazoComo: 'dias', prazoQuantos: 40 });
        expect((await l.papel(g.papelId)).vence_em).toBe('2027-05-18');
        await desfazer(g.id, versao + 2);
        expect(await retrato(g)).toEqual(entregue);
        await desfazer(g.id, versao + 3);
        expect(await retrato(g)).toEqual(antes);
      });
    });
  });
}
