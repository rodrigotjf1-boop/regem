import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { LojaDoFiscal, abrirALoja, codigo, insere, outraFoto, pararORelogio, soltarORelogio, umPapel } from './a-loja-do-fiscal.teste-spec';
import type { CasoAberto, ListaDoPresidente } from './casos-leitura.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// COM VENCIMENTOS, com o banco: o papel é um só, e as duas telas dizem a mesma data. Os ajustes daqui, o feriado que a loja marca, a ficha do leitor e o que se
// encerra lá andam juntos. Com a peça desligada, Vencimentos é o de sempre, e nada daqui grava.

const TABELAS = ['fiscalizacao_ajuste', 'fiscalizacao_visita', 'fiscalizacao_caso', 'fiscalizacao_ponto', 'fiscalizacao_foto', 'fiscalizacao_evento'];

export function provaComVencimentos(url: () => string): void {
  describe('junto com Vencimentos', () => {
    let l: LojaDoFiscal;
    const abrir = (id: string): Promise<CasoAberto> => l.casos.abrir(l.sergio, null, id);
    const naLista = async (id: string) => ((await l.casos.listar(l.sergio, null)) as ListaDoPresidente).itens.find((i) => i.id === id)!;
    const la = async (papelId: string): Promise<any> => (await l.vencimentos.listar(l.sergio, null, {})).itens.find((i: any) => i.id === papelId);
    const folga = async (papelId: string): Promise<number> => (await l.papel(papelId)).folga_dias;
    const guardarLa = (o: Record<string, unknown> = {}) =>
      l.vencimentos.guardar(l.sergio, null, { unidadeId: l.CENTRO, tipo: 'auto_infracao', nome: 'Auto de infração', orgao: 'Procon', venceEm: '2027-05-10', folgaDias: 10, ...o } as any, umPapel());
    const entregar = (id: string, versao: number) => l.respostas.protocolo(l.sergio, null, id, { versao, dia: '2027-04-08', numero: 'P-1', quem: 'advogado' }, undefined);

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    describe('os ajustes', () => {
      it('os dois avisos ao presidente, como estão no Mister: a tela nunca diz "Ligado" quando ninguém recebe', async () => {
        const avisos = async () => Object.values((await l.ajustes.ver(l.sergio)).avisos);
        expect(await avisos()).toEqual(['nao_chega', 'nao_chega']);
        await l.comMister(async () => {
          expect(await avisos()).toEqual(['ligado', 'ligado']);
          // Desligar o Mister numa loja tira só aquela.
          await insere(l.pool, 'modulo_ativacao', { tenant_id: l.T, unidade_id: l.NORTE, modulo: 'mister', ativo: false });
          expect(await avisos()).toEqual(['em_parte', 'em_parte']);
          await l.q(`delete from modulo_ativacao where tenant_id = $1 and unidade_id is not null`, [l.T]);
          // Cada um tem a regra dele. Marcado só o gerente, o papel que ele não vê vai ao presidente do mesmo jeito.
          await insere(l.pool, 'mister_aviso_regra', { tenant_id: l.T, tipo: 'fiscal_na_loja', ligado: false, destinos: ['presidente'] });
          await insere(l.pool, 'mister_aviso_regra', { tenant_id: l.T, tipo: 'vencimento_dia_seguro', ligado: true, destinos: ['gerente'] });
          expect(await avisos()).toEqual(['desligado', 'ligado']);
          await l.q(`update mister_vinculo set pausado_em = now() where tenant_id = $1`, [l.T]);
          expect(await avisos()).toEqual(['desligado', 'nao_chega']);
        });
        expect(await avisos()).toEqual(['nao_chega', 'nao_chega']);
      });

      it('mudar os dias de quem responde muda o dia seguro aqui e lá, só dos papéis que ainda pedem resposta', async () => {
        // O último é terça, 20/04. Cinco dias antes, quinta, 15/04; três dias antes é sábado, e volta para sexta, 16/04.
        const doAdvogado = await l.guardar({ chegou: '2027-04-05' });
        const daContadora = await l.guardar({ chegou: '2027-04-05', responde: 'contadora' });
        const jaEntregue = await l.guardar({ chegou: '2027-04-05' });
        await entregar(jaEntregue.id, 2);
        expect(await l.ajustes.ver(l.sergio)).toEqual({ advogado: 5, contadora: 3, avisarAdvogado: false, gerentePapeis: true, lembrarFotos: true, gerenteVisitas: true, versao: 1, quem: null, quando: null, avisos: { chegada: 'nao_chega', diaSeguro: 'nao_chega' } });
        expect([(await naLista(doAdvogado.id)).seguro, (await naLista(daContadora.id)).seguro]).toEqual(['15/04', '16/04']);

        expect(await l.ajustes.salvar(l.sonia, { versao: 1, advogado: 7, contadora: 5 })).toMatchObject({ advogado: 7, contadora: 5, versao: 2, quem: 'Sônia Prado' });
        expect([(await naLista(doAdvogado.id)).seguro, (await la(doAdvogado.papelId)).diaSeguro, await folga(doAdvogado.papelId)]).toEqual(['13/04', '2027-04-13', 7]);
        expect([(await naLista(daContadora.id)).seguro, (await la(daContadora.papelId)).diaSeguro, await folga(daContadora.papelId)]).toEqual(['15/04', '2027-04-15', 5]);
        expect(await folga(jaEntregue.papelId)).toBe(5);
        // O caso não mudou de versão: quem estava escrevendo nele não perde nada.
        expect((await l.caso(doAdvogado.id)).versao).toBe(2);

        // Quem salva por cima do que não viu recebe a recusa; o toque repetido, o que já foi feito.
        await expect(l.ajustes.salvar(l.sergio, { versao: 1, advogado: 3 })).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));
        expect(await l.ajustes.salvar(l.sonia, { versao: 1, advogado: 7, contadora: 5 })).toMatchObject({ versao: 2 });
        expect(await l.ajustes.salvar(l.sergio, { versao: 2, advogado: 5, contadora: 3 })).toMatchObject({ versao: 3, quem: 'Sérgio Lima' });
        expect(await folga(doAdvogado.papelId)).toBe(5);
      });

      it('dois salvando ao mesmo tempo: vale um, e o outro é avisado', async () => {
        const { versao } = await l.ajustes.ver(l.sergio);
        const r = await l.juntas([`select 1 from fiscalizacao_ajuste where tenant_id = $1 for update`, [l.T]], () => l.ajustes.salvar(l.sergio, { versao, lembrarFotos: false }), () => l.ajustes.salvar(l.sonia, { versao, avisarAdvogado: true }));
        expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
        const agora = await l.ajustes.ver(l.sergio);
        expect([agora.versao, agora.lembrarFotos === false, agora.avisarAdvogado].filter((x) => x === true).length).toBe(1);
      });
    });

    describe('a volta de cada 15 minutos', () => {
      it('acerta o auto que já estava guardado quando a peça ligou e o feriado que a loja marcou depois, sem mexer na data', async () => {
        const { id } = await l.desligada(() => guardarLa());
        const daOutra = await l.desligada(() => l.vencimentos.guardar(l.vizinha, null, { unidadeId: l.DA_OUTRA, tipo: 'auto_infracao', nome: 'Auto', venceEm: '2027-05-10', folgaDias: 10 } as any, umPapel()));
        expect(await l.volta.acertar([l.T])).toBe(1);
        // Cinco dias antes de segunda, 10/05: quarta, 05/05.
        expect(await l.papel(id)).toMatchObject({ vence_em: '2027-05-10', folga_dias: 5 });
        expect([await l.volta.acertar([l.T]), await folga(daOutra.id)]).toEqual([0, 10]);
        // A cidade para no dia 05/05: o seguro passa para terça, 04/05, aqui e lá.
        await insere(l.pool, 'dia_especial', { tenant_id: l.T, unidade_id: l.CENTRO, tipo: 'feriado', nome: 'Aniversário da cidade', data: '2027-05-05' });
        expect((await naLista(id)).seguro).toBe('04/05');
        expect(await l.volta.acertar([l.T])).toBe(1);
        expect([(await la(id)).diaSeguro, await folga(id)]).toEqual(['2027-05-04', 6]);
        // Ela não anota nada na história nem na trilha: ninguém mudou o papel.
        expect([await l.eventos(id), (await l.trilha(id)).map((t) => t.acao)]).toEqual([[], ['vencimento.guardar']]);
      });

      it('a empresa que falha não segura as seguintes: a falha vai ao log sem os valores da consulta, e a próxima volta acerta', async () => {
        await l.volta.acertar([l.T, l.OUTRA]);
        const guardou = await l.desligada(async () => ({
          [l.T]: (await guardarLa({ venceEm: '2027-06-10' })).id,
          [l.OUTRA]: (await l.vencimentos.guardar(l.vizinha, null, { unidadeId: l.DA_OUTRA, tipo: 'auto_infracao', nome: 'Auto', venceEm: '2027-06-10', folgaDias: 10 } as any, umPapel())).id,
        }));
        // Cinco dias antes de quinta, 10/06, é sábado: volta para sexta, seis dias antes. A volta vai pela ordem do id: a que falha é a primeira.
        const [falha, seguinte] = [l.T, l.OUTRA].sort();
        await l.q(`create function falha_de_proposito() returns trigger language plpgsql as $f$ begin if new.tenant_id = '${falha}' then raise exception 'falha de propósito'; end if; return new; end $f$`);
        await l.q(`create trigger falha_de_proposito before update on vencimento_papel for each row execute function falha_de_proposito()`);
        const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        try {
          expect(await l.volta.acertar([l.T, l.OUTRA])).toBe(1);
          expect([await folga(guardou[falha]), await folga(guardou[seguinte])]).toEqual([10, 6]);
          expect(erro.mock.calls).toEqual([[`As datas dos papéis de fiscal da empresa ${falha} não foram acertadas: [P0001] falha de propósito`]]);
        } finally {
          erro.mockRestore();
          await l.q('drop function falha_de_proposito() cascade');
        }
        expect([await l.volta.acertar([l.T, l.OUTRA]), await folga(guardou[falha])]).toEqual([1, 6]);
      });
    });

    describe('o que se faz lá aparece aqui', () => {
      it('a defesa entregue pela tela de Vencimentos chega ao caso; desfazer vale dos dois lados', async () => {
        const g = await l.guardar({ chegou: '2027-04-05' });
        await l.comLeitor(() => l.acoes.encerrar(l.sergio, null, g.papelId, { como: 'defesa', dia: '2027-04-08', protocolo: 'V-1' }));
        const a = await abrir(g.id);
        expect([a.situacao, a.versao, a.topo.texto]).toEqual(['espera', 3, 'A defesa foi entregue em quinta, 08/04, com o protocolo V-1.']);
        expect(a.historia.at(-1)!.texto).toMatch(/^A defesa foi entregue, com o protocolo V-1, pela tela de Vencimentos/);
        // Quem tinha a gaveta aberta antes é avisado.
        await expect(entregar(g.id, 2)).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
        await l.respostas.desfazer(l.sergio, null, g.id, 3);
        expect([(await l.papel(g.papelId)).encerrado_em, (await abrir(g.id)).acoes]).toEqual([null, ['protocolo', 'ponto', 'editar']]);

        // Entregue por aqui e desfeito por lá: a pilha de passos daqui não vale mais.
        await entregar(g.id, 4);
        await l.respostas.decisao(l.sergio, null, g.id, { versao: 5, dia: '2027-04-08', como: 'aceita' }, undefined);
        const { encerrado } = await la(g.papelId);
        expect(encerrado).toMatchObject({ como: 'defesa', dia: '2027-04-08', protocolo: 'P-1' });
        await l.comLeitor(() => l.acoes.reabrir(l.sergio, null, g.papelId, { encerradoEm: encerrado.em }));
        const b = await abrir(g.id);
        expect([b.versao, b.situacao, b.acoes, (await l.caso(g.id)).decisao]).toEqual([7, 'corre', ['protocolo', 'ponto', 'editar'], null]);
        expect(b.historia.at(-1)!.texto).toBe('Você desfez a entrega, pela tela de Vencimentos');
      });

      it('com o leitor desligado, o auto entregue por aqui deixa de pedir data em Vencimentos', async () => {
        const g = await l.guardar({ chegou: '2027-03-20', prazoQuantos: 10, prazoComo: 'dias' });
        expect((await la(g.papelId)).situacao).toBe('vencido');
        await entregar(g.id, 2);
        expect(await la(g.papelId)).toMatchObject({ situacao: 'em_dia', diaSeguro: null, encerrado: { frase: expect.stringContaining('P-1') } });
      });

      it('a ficha do leitor é o que o papel diz; corrigir aqui vale mais que ela, e conferir a ficha de novo volta a valer', async () => {
        const g = await l.peloLeitor();
        const a = await abrir(g.id);
        expect(a.campos).toMatchObject({ orgao: 'vigilancia', tipo: 'auto', numero: '0417/2026', recebidoDia: '2026-12-21', prazoComo: 'dias', prazoQuantos: 15, multa: 420_000 });
        // A nossa conta e a do leitor dão o mesmo: 05/01, com o dia seguro na quinta, 31/12.
        expect(await l.papel(g.papelId)).toMatchObject({ vence_em: '2027-01-05', folga_dias: 5 });
        await l.papeis.editar(l.sergio, null, g.id, { versao: a.versao, prazoComo: 'dias', prazoQuantos: 20 });
        const mudado = await l.papel(g.papelId);
        expect([mudado.vence_em, mudado.datas.find((d: any) => d.decide)]).toEqual(['2027-01-10', { chave: 'defesa', dia: '2027-01-10', folga: mudado.folga_dias, decide: true, conta: 'Pela conta da Fiscalização' }]);
        await l.comLeitor(async () => {
          const { sha256, versaoLida, ficha } = ((await l.leitor.detalhe(l.sergio, null, g.papelId)) as any).leitura;
          await l.leitor.gravarFicha(l.sergio, null, g.papelId, { sha256, versaoLida, ficha });
        });
        const b = await abrir(g.id);
        expect([b.campos.prazoQuantos, (await l.papel(g.papelId)).vence_em]).toEqual([15, '2027-01-05']);
      });

      it('o dia seguro que Vencimentos e o leitor dizem, antes e depois de guardar, é o da lista daqui', async () => {
        const { versao } = await l.ajustes.ver(l.sergio);
        await l.ajustes.salvar(l.sergio, { versao, advogado: 7, contadora: 3 });
        try {
          // Sem ler: sete dias antes de quinta, 10/06. Os dez digitados lá não valem.
          const semLer = await guardarLa({ venceEm: '2027-06-10' });
          expect(semLer).toMatchObject({ venceEm: '2027-06-10', diaSeguro: '2027-06-03', folgaDias: 7, avisoEm: '2027-06-03' });
          expect([(await naLista(semLer.id)).seguro, (await la(semLer.id)).diaSeguro]).toEqual(['03/06', semLer.avisoEm]);

          // Lido: sete dias antes de terça, 05/01.
          const { id, papelId, lida, guardou } = await l.peloLeitor();
          expect([lida.ultimoDiaSeguro, lida.folgaDias, lida.datas.find((d: any) => d.decide).diaSeguro]).toEqual(['2026-12-29', 7, '2026-12-29']);
          expect(guardou).toMatchObject({ venceEm: '2027-01-05', diaSeguro: '2026-12-29', folgaDias: 7, avisoEm: '2026-12-29' });
          expect((await la(papelId)).diaSeguro).toBe('2026-12-29');

          // Com a contabilidade são três dias: sábado, 02/01, volta para quinta, porque sexta é feriado.
          await l.papeis.editar(l.sergio, null, id, { versao: (await abrir(id)).versao, responde: 'contadora' });
          await l.comLeitor(async () => {
            const { sha256, versaoLida, ficha } = ((await l.leitor.detalhe(l.sergio, null, papelId)) as any).leitura;
            const conta = await l.leitor.conta(l.sergio, null, { papelId, ficha });
            expect([conta.ultimoDiaSeguro, conta.folgaDias]).toEqual(['2026-12-31', 5]);
            expect(await l.leitor.gravarFicha(l.sergio, null, papelId, { sha256, versaoLida, ficha })).toMatchObject({ venceEm: '2027-01-05', diaSeguro: '2026-12-31', folgaDias: 5 });
          });
          expect((await la(papelId)).diaSeguro).toBe('2026-12-31');
        } finally {
          await l.ajustes.salvar(l.sergio, { versao: versao + 1, advogado: 5, contadora: 3 });
        }
      });

      it('guardado direto pelo leitor, sem passar pela caixa, o papel também entra na lista', async () => {
        const [antes] = await l.q(`select count(*)::int as n from fiscalizacao_caso where tenant_id = $1`, [l.T]);
        const { id } = await guardarLa({ orgao: 'Corpo de Bombeiros' });
        expect(await naLista(id)).toMatchObject({ orgao: 'Bombeiros', ultimo: '10/05', papel: 'papel' });
        // E a folga digitada lá já volta à conta daqui, na mesma gravação.
        expect([(await la(id)).diaSeguro, (await l.q(`select count(*)::int as n from fiscalizacao_caso where tenant_id = $1`, [l.T]))[0].n]).toEqual(['2027-05-04', antes.n]);
      });
    });

    describe('com a peça desligada', () => {
      const contar = async () => Promise.all(TABELAS.map(async (t) => (await l.q(`select count(*)::int as n from ${t} where tenant_id = $1`, [l.T]))[0].n));

      it('toda porta recusa antes de olhar qualquer coisa', async () => {
        const g = await l.guardar({ chegou: '2027-04-05' });
        await l.pontos.criar(l.sergio, null, g.id, { chave: randomUUID(), texto: 'Trocar o ralo' });
        const [p] = await l.pontosDe(g.id);
        const antes = await contar();
        await l.desligada(async () => {
          const v = { versao: 2 };
          const portas: (() => unknown)[] = [
            () => l.casos.disponivel(l.sergio), () => l.casos.listar(l.sergio, null), () => l.casos.listar(l.marina, l.CENTRO), () => l.casos.abrir(l.sergio, null, g.id), () => l.casos.arquivo(l.sergio, null, g.id),
            () => l.papeis.mandar(l.marina, l.CENTRO, { recebidoDia: '2027-04-08' }, [umPapel()]), () => l.papeis.conferir(l.sergio, null, g.id, { ...v, prazoComo: 'sem' }), () => l.papeis.editar(l.sergio, null, g.id, { ...v, numero: '1' }),
            () => l.papeis.descartar(l.sergio, null, g.id, 2), () => entregar(g.id, 2), () => l.respostas.decisao(l.sergio, null, g.id, { ...v, dia: '2027-04-08', como: 'aceita' }, undefined),
            () => l.respostas.desfazer(l.sergio, null, g.id, 2), () => l.pontos.criar(l.sergio, null, g.id, { chave: randomUUID(), texto: 'x' }), () => l.pontos.feito(l.marina, l.CENTRO, p.id, { dia: '2027-04-08' }, outraFoto()),
            () => l.pontos.desfazer(l.marina, l.CENTRO, p.id), () => l.pontos.tirar(l.sergio, null, p.id), () => l.fotos.abrir(l.sergio, null, randomUUID()), () => l.ajustes.ver(l.sergio), () => l.ajustes.salvar(l.sergio, { versao: 1, advogado: 7 }),
          ];
          const daVisita: (() => unknown)[] = [
            () => l.visitas.ver(l.marina, l.CENTRO), () => l.visitas.comecar(l.marina, l.CENTRO, { chave: randomUUID(), orgao: 'procon' }), () => l.visitas.corrigir(l.marina, l.CENTRO, g.id, { versao: 1, orgao: 'procon' }),
            () => l.visitas.fiscal(l.marina, l.CENTRO, g.id, { versao: 1, nome: 'Ana' }), () => l.visitas.pergunta(l.marina, l.CENTRO, g.id, { chave: randomUUID(), texto: 'x' }),
            () => l.visitas.foto(l.marina, l.CENTRO, g.id, umPapel()), () => l.visitas.saiu(l.marina, l.CENTRO, g.id, { versao: 1, saiu: true }), () => l.visitas.orientou(l.marina, l.CENTRO, g.id, { versao: 1 }),
            () => l.visitas.engano(l.marina, l.CENTRO, g.id, 1), () => l.mostrar.listar(l.marina, l.CENTRO, { orgao: 'procon' }),
          ];
          for (const porta of [...portas, ...daVisita]) await expect((async () => porta())()).rejects.toMatchObject(codigo('FISCALIZACAO_INDISPONIVEL'));
          expect(await l.volta.acertar([l.T])).toBe(0);
        });
        expect(await contar()).toEqual(antes);
      });

      it('Vencimentos é o de sempre: a folga digitada fica, nada nasce aqui, e a trilha tem o nome de sempre', async () => {
        const antes = await contar();
        await l.desligada(async () => {
          const { id, ...disse } = await guardarLa({ folgaDias: 3 });
          expect(disse).toEqual({ venceEm: '2027-05-10', diaSeguro: '2027-05-07', folgaDias: 3, nome: 'Auto de infração', avisoEm: '2027-05-07' });
          expect(await l.papel(id)).toMatchObject({ vence_em: '2027-05-10', folga_dias: 3 });
          await l.vencimentos.editar(l.sergio, null, id, { venceEm: '2027-05-11', folgaDias: 4 } as any);
          expect(await l.papel(id)).toMatchObject({ vence_em: '2027-05-11', folga_dias: 4 });
          expect(Object.keys(await la(id))).not.toContain('encerrado');
          await l.comLeitor(async () => {
            const { encerrado } = await l.acoes.encerrar(l.sergio, null, id, { como: 'defesa', dia: '2027-04-08', semProtocolo: true });
            await l.acoes.reabrir(l.sergio, null, id, { encerradoEm: encerrado.em });
          });
          await l.vencimentos.apagar(l.sergio, null, id);
          expect((await l.trilha(id)).map((t) => t.acao)).toEqual(['vencimento.guardar', 'vencimento.editar', 'vencimento.encerrou', 'vencimento.reabriu', 'vencimento.apagar']);
        });
        expect(await contar()).toEqual(antes);
      });

      it('ligada, os outros papéis de Vencimentos também não mudam em nada', async () => {
        const antes = await contar();
        const { id } = await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.CENTRO, tipo: 'alvara', nome: 'Alvará', venceEm: '2027-12-10', folgaDias: 60 } as any, umPapel());
        await l.vencimentos.editar(l.sergio, null, id, { venceEm: '2027-12-11' } as any);
        expect([await l.papel(id), Object.keys(await la(id)).includes('encerrado')]).toEqual([expect.objectContaining({ vence_em: '2027-12-11', folga_dias: 60 }), false]);
        await l.vencimentos.apagar(l.sergio, null, id);
        expect([await contar(), (await l.trilha(id)).map((t) => t.acao)]).toEqual([antes, ['vencimento.guardar', 'vencimento.editar', 'vencimento.apagar']]);
      });
    });
  });
}
