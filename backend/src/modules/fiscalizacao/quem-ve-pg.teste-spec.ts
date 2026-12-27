import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { FOTO, HOJE, LojaDoFiscal, abrirALoja, codigo, outraFoto, pararORelogio, soltarORelogio, umPapel } from './a-loja-do-fiscal.teste-spec';
import type { ListaDoGerente, ListaDoPresidente } from './casos-leitura.service';
import { ORGAOS } from './fiscalizacao.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM VÊ O QUÊ, com o banco (QF-11): o papel, o valor, o prazo, a defesa e quem responde nunca chegam à gerência em corpo nenhum — a prova olha a resposta do
// servidor, e não a tela. Outra loja e outra empresa não veem nada. E a trilha da empresa, que a gerência também abre, não conta o que o papel diz.

export function provaDeQuemVe(url: () => string): void {
  describe('quem vê o quê', () => {
    let l: LojaDoFiscal;
    /** O auto que a prova procura nas respostas: cada campo com um texto que não existe em mais nenhum lugar. */
    let auto: { id: string; papelId: string };
    let entregue: { id: string; papelId: string };
    let ponto: any;
    let comprovante: string;
    let depois: string;
    /** O que nunca vai à gerência: número, assunto, valor, prazo, protocolo, quem responde, e os endereços do caso e do papel. */
    const nadaDoPapel = (corpo: unknown): void => {
      const texto = JSON.stringify(corpo);
      expect(texto).not.toMatch(/NUM-7788|ASSUNTO-SECRETO|PROT-5544|987654|9\.876,54|16\/04|09\/04|2027-04-16|2027-04-09|Dr\. Reis|Rita|advogad|contador|defesa|multa|protocolo|Auto de infra/i);
      for (const id of [auto.id, auto.papelId, entregue.id, entregue.papelId]) expect(texto).not.toContain(id);
    };

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
      const segredos = { chegou: '2027-04-06', prazoComo: 'dias', prazoQuantos: 10, numero: 'NUM-7788', assunto: 'ASSUNTO-SECRETO', multa: 987_654, responde: 'advogado', quemManda: l.marina } as const;
      auto = await l.guardar({ ...segredos } as any);
      entregue = await l.guardar({ ...segredos } as any);
      await l.pontos.criar(l.sergio, null, auto.id, { chave: randomUUID(), texto: 'Trocar o ralo\nFixar a prateleira' });
      [ponto] = await l.pontosDe(auto.id);
      await l.pontos.feito(l.marina, l.CENTRO, ponto.id, { dia: '2027-04-08' }, outraFoto());
      await l.respostas.protocolo(l.sergio, null, entregue.id, { versao: 2, dia: '2027-04-08', numero: 'PROT-5544', quem: 'advogado' }, { buffer: FOTO });
      [{ id: comprovante }] = await l.fotosDe('caso_id', entregue.id);
      [{ id: depois }] = await l.fotosDe('ponto_id', ponto.id);
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });

    it('a gerente recebe a parte da loja e as visitas, e nada do papel, em toda porta que é dela', async () => {
      const lista = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
      expect([lista.papel, lista.pontos.map((p) => p.texto), lista.visitas]).toEqual([
        'gerente', ['Fixar a prateleira', 'Trocar o ralo'],
        [{ orgao: 'Vigilância Sanitária', quando: 'Em 06/04', soOrientou: false }, { orgao: 'Vigilância Sanitária', quando: 'Em 06/04', soOrientou: false }],
      ]);
      expect(Object.keys(lista).sort()).toEqual(['abertas', 'faixa', 'hoje', 'lojas', 'papel', 'pedeFoto', 'pontos', 'visitas']);
      nadaDoPapel(lista);
      nadaDoPapel(l.casos.disponivel(l.marina));
      nadaDoPapel(await l.papeis.mandar(l.marina, l.CENTRO, { recebidoDia: '2027-04-08', orgao: 'vigilancia' }, [umPapel()]));
      nadaDoPapel(await l.pontos.desfazer(l.marina, l.CENTRO, ponto.id));
      nadaDoPapel(await l.pontos.feito(l.marina, l.CENTRO, ponto.id, { dia: '2027-04-08' }, outraFoto()));
      // Buscar pelo número que ela imagina não muda a resposta: a lista dela nem olha a busca.
      expect(await l.casos.listar(l.marina, l.CENTRO, { busca: 'NUM-7788', situacao: 'urgente' })).toEqual(await l.casos.listar(l.marina, l.CENTRO));
      // E o papel também não aparece para ela em Vencimentos.
      const la = await l.vencimentos.listar(l.marina, l.CENTRO, {});
      expect(la.itens.some((i: any) => [auto.papelId, entregue.papelId].includes(i.id))).toBe(false);
      nadaDoPapel(la.itens);
    });

    it('com o fiscal na loja também não: nem na visita, nem nos papéis para mostrar, nem no que cada toque responde', async () => {
      const { versao } = await l.ajustes.ver(l.sergio);
      await l.ajustes.salvar(l.sergio, { versao, avisarAdvogado: true });
      const v = await l.noDia(HOJE, () => l.visitas.comecar(l.marina, l.CENTRO, { chave: randomUUID(), orgao: 'vigilancia' }));
      const respostas = [
        v, await l.visitas.fiscal(l.marina, l.CENTRO, v.id, { versao: 1, nome: 'Ana Prado' }), await l.visitas.pergunta(l.marina, l.CENTRO, v.id, { chave: randomUUID(), texto: 'Tem laudo?' }),
        await l.visitas.foto(l.marina, l.CENTRO, v.id, outraFoto()), await l.visitas.ver(l.marina, l.CENTRO),
      ];
      // O presidente recebe o recado ao advogado, que só vale enquanto o fiscal está na loja.
      const recado = async (): Promise<string | null | undefined> => (await l.visitas.ver(l.sergio, null)).visitas[0].advogado?.para.nome;
      expect(await recado()).toBe('Dr. Reis');
      respostas.push(await l.visitas.saiu(l.marina, l.CENTRO, v.id, { versao: 2, saiu: true }), await l.visitas.ver(l.marina, l.CENTRO));
      expect(await recado()).toBeUndefined();
      respostas.forEach(nadaDoPapel);
      for (const orgao of ORGAOS) {
        const { papeis, ...resto } = await l.mostrar.listar(l.marina, l.CENTRO, { orgao });
        // "Peça à contabilidade" é onde o registro dos empregados mora: não é quem responde a papel nenhum.
        nadaDoPapel([resto, papeis.filter((p) => p.id !== 'registro')]);
      }
      nadaDoPapel(await l.visitas.orientou(l.marina, l.CENTRO, v.id, { versao: 3, texto: 'Pôr a tampa no lixo' }));
      const lista = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
      nadaDoPapel(lista);
      // No mesmo dia, a que entrou por último vem primeiro: a ordem não muda de uma leitura para a outra.
      expect(lista.visitas!.slice(0, 2)).toEqual([{ orgao: 'Vigilância Sanitária', quando: 'Em 08/04', soOrientou: true }, { orgao: 'Vigilância Sanitária', quando: 'Em 08/04', soOrientou: false }]);
      await l.ajustes.salvar(l.sergio, { versao: versao + 1, avisarAdvogado: false });
      await l.papeis.descartar(l.sergio, null, v.id, 1);
    });

    it('o que é do presidente ela não alcança, e a recusa não conta se o papel existe', async () => {
      const recusas = async (id: string): Promise<unknown[]> => {
        const v = { versao: 2 };
        const portas: (() => unknown)[] = [
          () => l.casos.abrir(l.marina, l.CENTRO, id), () => l.casos.arquivo(l.marina, l.CENTRO, id), () => l.papeis.editar(l.marina, l.CENTRO, id, { ...v, numero: '1' }),
          () => l.papeis.conferir(l.marina, l.CENTRO, id, { ...v, prazoComo: 'sem' }), () => l.papeis.descartar(l.marina, l.CENTRO, id, 2),
          () => l.respostas.protocolo(l.marina, l.CENTRO, id, { ...v, dia: '2027-04-08', numero: 'P', quem: 'loja' }, undefined), () => l.respostas.decisao(l.marina, l.CENTRO, id, { ...v, dia: '2027-04-08', como: 'aceita' }, undefined),
          () => l.respostas.desfazer(l.marina, l.CENTRO, id, 2), () => l.pontos.criar(l.marina, l.CENTRO, id, { chave: randomUUID(), texto: 'x' }), () => l.pontos.tirar(l.marina, l.CENTRO, id),
          () => l.ajustes.ver(l.marina), () => l.ajustes.salvar(l.marina, { versao: 1, advogado: 7 }),
        ];
        const r: unknown[] = [];
        for (const porta of portas) {
          try {
            await porta();
            r.push('passou');
          } catch (e: any) {
            r.push(e.response);
          }
        }
        return r;
      };
      const doAuto = await recusas(auto.id);
      expect(doAuto.map((x: any) => x.code)).toEqual(Array(12).fill('SO_PRESIDENTE'));
      expect(await recusas(randomUUID())).toEqual(doAuto);
      expect((await l.caso(auto.id)).versao).toBe(2);
    });

    it('a foto do comprovante e a da decisão são do presidente; a de como ficou, da loja dela', async () => {
      expect((await l.fotos.abrir(l.sergio, null, comprovante)).mime).toBe('image/png');
      await expect(l.fotos.abrir(l.marina, l.CENTRO, comprovante)).rejects.toMatchObject(codigo('FOTO_NAO_ENCONTRADA'));
      expect((await l.fotos.abrir(l.marina, l.CENTRO, depois)).mime).toBe('image/png');
      for (const [quem, loja] of [[l.paulo, l.NORTE], [l.vizinha, null], [l.vizinho, l.DA_OUTRA]] as [AuthUser, string | null][])
        for (const id of [comprovante, depois]) await expect(l.fotos.abrir(quem, loja, id)).rejects.toMatchObject(codigo('FOTO_NAO_ENCONTRADA'));
    });

    it('outra empresa não vê nem mexe, e o presidente olhando outra loja também não', async () => {
      for (const [quem, loja] of [[l.vizinha, null], [l.sergio, l.NORTE]] as [AuthUser, string | null][]) {
        const v = { versao: 2 };
        const nao = codigo('PAPEL_NAO_ENCONTRADO');
        const lista = (await l.casos.listar(quem, loja)) as ListaDoPresidente;
        expect(lista.itens.concat(lista.pede as any).some((i) => [auto.id, entregue.id].includes(i.id))).toBe(false);
        for (const id of [auto.id, auto.papelId]) {
          await expect(l.casos.abrir(quem, loja, id)).rejects.toMatchObject(nao);
          await expect(l.casos.arquivo(quem, loja, id)).rejects.toMatchObject(nao);
        }
        await expect(l.papeis.editar(quem, loja, auto.id, { ...v, numero: '1' })).rejects.toMatchObject(nao);
        await expect(l.papeis.descartar(quem, loja, auto.id, 2)).rejects.toMatchObject(nao);
        await expect(l.respostas.protocolo(quem, loja, auto.id, { ...v, dia: '2027-04-08', numero: 'P', quem: 'loja' }, undefined)).rejects.toMatchObject(nao);
        await expect(l.respostas.decisao(quem, loja, entregue.id, { versao: 3, dia: '2027-04-08', como: 'aceita' }, undefined)).rejects.toMatchObject(nao);
        await expect(l.respostas.desfazer(quem, loja, entregue.id, 3)).rejects.toMatchObject(nao);
        await expect(l.pontos.criar(quem, loja, auto.id, { chave: randomUUID(), texto: 'x' })).rejects.toMatchObject(nao);
        for (const acao of ['desfazer', 'tirar'] as const) await expect(l.pontos[acao](quem, loja, ponto.id)).rejects.toMatchObject(codigo('PONTO_NAO_ENCONTRADO'));
      }
      expect([(await l.caso(auto.id)).versao, (await l.caso(entregue.id)).versao]).toEqual([2, 3]);
      // O gerente da outra loja da mesma empresa: a parte dele é outra.
      const doPaulo = (await l.casos.listar(l.paulo, l.NORTE)) as ListaDoGerente;
      expect([doPaulo.pontos, doPaulo.visitas]).toEqual([[], []]);
    });

    it('a trilha que a gerência abre não conta o papel; a do presidente conta', async () => {
      // De tudo um pouco, por todas as portas que gravam: aqui, em Vencimentos e na caixa.
      const g = await l.guardar({ chegou: '2027-04-06', numero: 'NUM-7788', multa: 987_654, assunto: 'ASSUNTO-SECRETO', prazoComo: 'dias', prazoQuantos: 10 });
      await l.papeis.editar(l.sergio, null, g.id, { versao: 2, numero: 'NUM-7788-B', multa: 9_876_54 });
      await l.respostas.protocolo(l.sergio, null, g.id, { versao: 3, dia: '2027-04-08', numero: 'PROT-5544', quem: 'advogado' }, undefined);
      await l.respostas.decisao(l.sergio, null, g.id, { versao: 4, dia: '2027-04-08', como: 'multa', valor: 987_654 }, undefined);
      await l.respostas.desfazer(l.sergio, null, g.id, 5);
      await l.vencimentos.editar(l.sergio, null, g.papelId, { venceEm: '2027-04-16', numero: 'NUM-7788-C' } as any);
      await l.vencimentos.resolvendo(l.sergio, null, g.papelId, {});
      await l.casos.arquivo(l.sergio, null, g.id);
      await l.vencimentos.apagar(l.sergio, null, g.papelId);
      await l.ajustes.salvar(l.sergio, { versao: (await l.ajustes.ver(l.sergio)).versao, contadora: 5 });

      const daGerencia = (await l.auditoria.listar(l.T, { ehPresidente: false })).registros;
      const doPresidente = (await l.auditoria.listar(l.T, { ehPresidente: true })).registros;
      // A loja arrumando é da loja; o resto, quem lê é o presidente.
      expect([...new Set(daGerencia.map((r: any) => r.acao))].filter((a: any) => !a.startsWith('fiscalizacao_ponto_') && a !== 'fiscalizacao_foto')).toEqual([]);
      nadaDoPapel(daGerencia);
      const acoes = new Set(doPresidente.map((r: any) => r.acao));
      for (const a of ['conferiu', 'mudou', 'entregou', 'decidiu', 'desfez', 'papel_mandado', 'ajustes', 'ponto_novo']) expect(acoes).toContain(`so_presidente_fiscalizacao_${a}`);
      for (const a of ['vencimento.guardar', 'vencimento.editar', 'vencimento.apagar']) expect(acoes).toContain(`so_presidente_${a}`);
      // Nem a do presidente guarda o texto do papel ou o nome do fiscal.
      expect(JSON.stringify(doPresidente)).not.toMatch(/ASSUNTO-SECRETO/);
    });

    it('com o ajuste desligado, a gerente deixa de ver as visitas, e a parte da loja continua', async () => {
      const { versao } = await l.ajustes.ver(l.sergio);
      await l.ajustes.salvar(l.sergio, { versao, gerenteVisitas: false });
      const lista = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
      expect([lista.visitas, lista.pontos.length]).toEqual([null, 2]);
      await l.ajustes.salvar(l.sergio, { versao: versao + 1, gerenteVisitas: true });
    });

    it('com a separação por empresa ligada no banco, tudo segue igual, e o pedido de uma empresa nunca lê a outra', async () => {
      const noAr = l.comoNoAr;
      expect(await comEmpresaNoBanco(l.T, () => noAr.casos.listar(l.sergio, null))).toEqual(await l.casos.listar(l.sergio, null));
      expect(await comEmpresaNoBanco(l.T, () => noAr.casos.listar(l.marina, l.CENTRO))).toEqual(await l.casos.listar(l.marina, l.CENTRO));
      expect(await comEmpresaNoBanco(l.T, () => noAr.casos.abrir(l.sergio, null, auto.id))).toEqual(await l.casos.abrir(l.sergio, null, auto.id));
      // O caminho inteiro escrevendo: mandar, conferir, pôr na lista, dar como feito, entregar, desfazer.
      await comEmpresaNoBanco(l.T, async () => {
        const { id } = await noAr.papeis.mandar(l.sergio, null, { recebidoDia: '2027-04-08', lojaId: l.CENTRO }, [umPapel()]);
        expect(await noAr.papeis.conferir(l.sergio, null, id!, { versao: 1, orgao: 'procon', prazoComo: 'dias', prazoQuantos: 10 })).toEqual({ id, versao: 2 });
        await noAr.pontos.criar(l.sergio, null, id!, { chave: randomUUID(), texto: 'Pôr o preço na porta' });
        const [p] = await l.pontosDe(id!);
        await noAr.pontos.feito(l.marina, l.CENTRO, p.id, { dia: '2027-04-08' }, outraFoto());
        await noAr.respostas.protocolo(l.sergio, null, id!, { versao: 2, dia: '2027-04-08', semNumero: true, quem: 'loja' }, outraFoto());
        await noAr.respostas.desfazer(l.sergio, null, id!, 3);
        expect((await noAr.casos.abrir(l.sergio, null, id!)).historia.length).toBe(6);
        await noAr.vencimentos.apagar(l.sergio, null, (await l.caso(id!)).papel_id);
      });
      // Um pedido que entrou como a outra empresa não lê esta nem com a pessoa errada na mão.
      const cruzada = (await comEmpresaNoBanco(l.OUTRA, () => l.comBarreira.casos.listar(l.sergio, null))) as ListaDoPresidente;
      expect([cruzada.itens, cruzada.lojas]).toEqual([[], []]);
      await expect(comEmpresaNoBanco(l.OUTRA, () => l.comBarreira.casos.abrir(l.sergio, null, auto.id))).rejects.toMatchObject(codigo('PAPEL_NAO_ENCONTRADO'));
    });
  });
}
