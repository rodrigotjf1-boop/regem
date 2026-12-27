import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { FOTO, LojaDoFiscal, abrirALoja, codigo, em, insere, outraFoto, pararORelogio, soltarORelogio, umPapel } from './a-loja-do-fiscal.teste-spec';
import type { ListaDoGerente, ListaDoPresidente } from './casos-leitura.service';
import type { Orgao } from './fiscalizacao.regras';
import { MAX_NA_VISITA } from './visitas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "O FISCAL ESTÁ AQUI" com o banco (QF2): a visita que a loja abre com o fiscal ao lado, o que se anota nela e os três jeitos de acabar. Dois toques, duas pessoas e a
// resposta que se perdeu no caminho nunca viram duas visitas.

export function provaDasVisitas(url: () => string): void {
  describe('"O fiscal está aqui"', () => {
    let l: LojaDoFiscal;
    const DIA = '2027-04-08';
    const naHora = <R>(hora: string, fn: () => Promise<R>): Promise<R> => l.noDia(em(DIA, hora), fn);
    const abrir = (u: AuthUser, orgao: Orgao = 'vigilancia', hora = '10:05') => naHora(hora, () => l.visitas.comecar(u, u.unidadeId ?? null, { chave: randomUUID(), orgao }));
    const ver = (u: AuthUser, hora = '10:20') => l.visitas.ver(u, u.unidadeId ?? null, em(DIA, hora));
    const quantas = async (): Promise<number> => (await l.q(`select count(*)::int as n from fiscalizacao_visita where tenant_id = $1`, [l.T]))[0].n;

    beforeAll(async () => {
      pararORelogio();
      l = await abrirALoja(url());
    }, 60_000);
    afterAll(async () => {
      await l?.fechar();
      soltarORelogio();
    });
    // Cada prova começa sem fiscal nenhum na loja.
    afterEach(() => l.q(`update fiscalizacao_visita set terminou_em = clock_timestamp(), terminou_como = 'engano' where tenant_id = any($1::uuid[]) and terminou_em is null`, [[l.T, l.OUTRA]]));

    describe('começar', () => {
      it('um toque abre a visita; o mesmo toque, e outra pessoa no mesmo órgão, entram na que está aberta', async () => {
        const chave = randomUUID();
        const r = await l.visitas.comecar(l.marina, l.CENTRO, { chave, orgao: 'vigilancia' });
        expect(r).toEqual({ id: expect.any(String), versao: 1, jaEstava: false });
        expect(await l.visitas.comecar(l.marina, l.CENTRO, { chave, orgao: 'vigilancia' })).toEqual({ ...r, jaEstava: true });
        expect(await l.visitas.comecar(l.sergio, null, { chave: randomUUID(), orgao: 'vigilancia', lojaId: l.CENTRO })).toEqual({ ...r, jaEstava: true });
        // Outro órgão ao mesmo tempo, e o mesmo órgão na outra loja, são outras visitas.
        const outras = [await abrir(l.marina, 'procon'), await abrir(l.paulo, 'vigilancia')];
        expect(new Set([r.id, ...outras.map((o) => o.id)]).size).toBe(3);
        expect(await l.visita(r.id)).toMatchObject({ tenant_id: l.T, unidade_id: l.CENTRO, orgao: 'vigilancia', comecou_por: l.marina.colaboradorId, comecou_por_nome: 'Marina Alves', saiu_em: null, terminou_em: null });
        expect(await l.eventosDaVisita(r.id)).toEqual([{ tipo: 'visita_comecou', texto: null, por_nome: 'Marina Alves', detalhe: { orgao: 'vigilancia' } }]);
        expect((await l.trilha(r.id)).map((t) => [t.acao, t.unidade_id])).toEqual([['so_presidente_fiscalizacao_visita_comecou', l.CENTRO]]);
      });

      it('duas pessoas tocam juntas: uma visita só, e um aviso só para dar', async () => {
        const tocar = (u: AuthUser) => () => l.visitas.comecar(u, l.CENTRO, { chave: randomUUID(), orgao: 'bombeiros' });
        const dupla = await l.juntas([`select 1 from unidade where id = $1 for update`, [l.CENTRO]], tocar(l.marina), tocar(l.sergio));
        const feitas = dupla.map((x) => (x.status === 'fulfilled' ? x.value : Promise.reject(x.reason)));
        const r = await Promise.all(feitas);
        expect([new Set(r.map((x) => x.id)).size, r.map((x) => x.jaEstava).sort()]).toEqual([1, [false, true]]);
        expect((await l.eventosDaVisita(r[0].id)).length).toBe(1);
      });

      it('a chave que já abriu uma visita não abre outra coisa', async () => {
        const chave = randomUUID();
        const r = await l.visitas.comecar(l.sergio, null, { chave, orgao: 'procon', lojaId: l.CENTRO });
        await expect(l.visitas.comecar(l.sergio, null, { chave, orgao: 'bombeiros', lojaId: l.CENTRO })).rejects.toMatchObject(codigo('JA_COMECOU'));
        await expect(l.visitas.comecar(l.sergio, null, { chave, orgao: 'procon', lojaId: l.NORTE })).rejects.toMatchObject(codigo('JA_COMECOU'));
        // Alguém corrigiu o órgão no meio: a resposta que se perdeu continua sendo a da mesma visita.
        await l.visitas.corrigir(l.marina, l.CENTRO, r.id, { versao: 1, orgao: 'trabalho' });
        expect(await l.visitas.comecar(l.sergio, null, { chave, orgao: 'procon', lojaId: l.CENTRO })).toEqual({ id: r.id, versao: 2, jaEstava: true });
      });

      it('a loja: o presidente diz qual; a gerente é sempre a dela', async () => {
        const antes = await quantas();
        const tocar = (u: AuthUser, unidade: string | null, lojaId?: string) => l.visitas.comecar(u, unidade, { chave: randomUUID(), orgao: 'procon', ...(lojaId ? { lojaId } : {}) });
        await expect(tocar(l.sergio, null)).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
        await expect(tocar(l.sergio, null, l.DA_OUTRA)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
        await expect(tocar(l.marina, l.CENTRO, l.NORTE)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
        await expect(tocar(l.suporte, null, l.CENTRO)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
        expect(await quantas()).toBe(antes);
      });
    });

    describe('durante a visita', () => {
      it('a tela da loja e a do presidente: quem veio, as faixas, as fotos e as perguntas, cada uma com a hora', async () => {
        const { id } = await abrir(l.paulo, 'vigilancia', '14:05');
        expect(await naHora('14:06', () => l.visitas.fiscal(l.paulo, l.NORTE, id, { versao: 1, nome: '  Ana   Prado ', matricula: 'VS-118' }))).toEqual({ id, versao: 2 });
        expect(await naHora('14:20', () => l.visitas.foto(l.paulo, l.NORTE, id, outraFoto()))).toEqual({ ok: true });
        expect(await naHora('14:25', () => l.visitas.pergunta(l.paulo, l.NORTE, id, { chave: randomUUID(), texto: ' Quem  fez o curso? ' }))).toEqual({ ok: true });
        const [{ id: foto }] = await l.fotosDe('visita_id', id);
        const dele = await ver(l.paulo, '14:30');
        expect(dele).toEqual({
          papel: 'gerente', lojas: [{ id: l.NORTE, nome: 'Loja Norte', hoje: DIA, agora: '14:30' }], lembrarFotos: true, medir: [],
          visitas: [
            {
              id, versao: 2, lojaId: l.NORTE, loja: 'Loja Norte', orgao: 'vigilancia', nome: 'Vigilância Sanitária', quem: 'O fiscal da Vigilância', deHoje: true, saiu: null, aviso: 'nao_saiu',
              faixas: {
                chegou: { tom: 'crit', titulo: 'O aviso ao presidente não saiu', texto: 'Ligue para ele agora e diga quem veio.' },
                olhando: { tom: 'info', titulo: 'A visita começou às 14:05', texto: 'Cada foto e cada anotação fica com a hora.' },
                foi: { tom: 'info', titulo: 'Ele já foi embora?', texto: 'Toque em "Ele saiu agora", e a hora fica anotada.' },
              },
              fiscal: { nome: 'Ana Prado', matricula: 'VS-118' }, fotos: [{ id: foto, nome: 'Foto, 14:20' }], perguntas: [{ texto: 'Quem fez o curso?', quando: '14:25' }],
            },
          ],
        });
        const doPresidente = await ver(l.sergio, '14:30');
        expect([doPresidente.papel, doPresidente.lojas.length, doPresidente.visitas.length]).toEqual(['presidente', 2, 1]);
        expect(doPresidente.visitas[0].faixas.chegou).toEqual({ tom: 'info', titulo: 'Paulo avisou às 14:05', texto: 'Vigilância Sanitária, Loja Norte.' });
        // No alto das duas listas, a visita aberta; a gerente da outra loja não a vê.
        const alto = async (u: AuthUser) => ((await l.casos.listar(u, u.unidadeId ?? null, {}, em(DIA, '14:30'))) as ListaDoPresidente | ListaDoGerente).abertas;
        expect(await alto(l.sergio)).toEqual([{ id, lojaId: l.NORTE, titulo: 'O fiscal da Vigilância está na loja', texto: 'Loja Norte. Paulo avisou às 14:05.' }]);
        expect(await alto(l.paulo)).toEqual([{ id, lojaId: l.NORTE, titulo: 'O fiscal da Vigilância está na loja', texto: 'Loja Norte. Você abriu a visita às 14:05.' }]);
        expect([await alto(l.marina), (await ver(l.marina)).visitas]).toEqual([[], []]);
        // O nome do fiscal fica só na visita: nem na trilha, nem na história.
        expect(JSON.stringify([await l.trilha(id), await l.eventosDaVisita(id)])).not.toMatch(/Ana Prado|VS-118/);
        expect((await l.trilha(id)).map((t) => t.acao)).toEqual(['visita_comecou', 'fiscal_anotado', 'foto', 'pergunta'].map((a) => `so_presidente_fiscalizacao_${a}`));
      });

      it('a foto da visita: a gerente abre enquanto o fiscal está lá; depois, só o presidente', async () => {
        const { id } = await abrir(l.marina, 'procon');
        await l.visitas.foto(l.marina, l.CENTRO, id, { buffer: FOTO });
        await l.visitas.foto(l.marina, l.CENTRO, id, { buffer: FOTO });
        const fotos = await l.fotosDe('visita_id', id);
        expect(fotos.length).toBe(1);
        expect((await l.fotos.abrir(l.marina, l.CENTRO, fotos[0].id)).nome).toBe('visita.png');
        await expect(l.fotos.abrir(l.paulo, l.NORTE, fotos[0].id)).rejects.toMatchObject(codigo('FOTO_NAO_ENCONTRADA'));
        await l.visitas.orientou(l.marina, l.CENTRO, id, { versao: 1 });
        await expect(l.fotos.abrir(l.marina, l.CENTRO, fotos[0].id)).rejects.toMatchObject(codigo('FOTO_NAO_ENCONTRADA'));
        expect((await l.fotos.abrir(l.sergio, null, fotos[0].id)).mime).toBe('image/png');
      });

      it('o órgão errado se corrige; dois do mesmo órgão na loja, não', async () => {
        const a = await abrir(l.marina, 'vigilancia');
        const b = await abrir(l.marina, 'procon');
        await expect(l.visitas.corrigir(l.marina, l.CENTRO, a.id, { versao: 1, orgao: 'procon' })).rejects.toMatchObject(codigo('JA_ABERTA'));
        expect(await l.visitas.corrigir(l.marina, l.CENTRO, a.id, { versao: 1, orgao: 'bombeiros' })).toEqual({ id: a.id, versao: 2 });
        // De novo o mesmo toque: já está como a pessoa pediu.
        expect(await l.visitas.corrigir(l.marina, l.CENTRO, a.id, { versao: 1, orgao: 'bombeiros' })).toEqual({ id: a.id, versao: 2 });
        await expect(l.visitas.corrigir(l.sergio, null, a.id, { versao: 1, orgao: 'trabalho' })).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));
        expect((await l.eventosDaVisita(a.id)).map((e) => [e.tipo, e.detalhe])).toEqual([['visita_comecou', { orgao: 'vigilancia' }], ['visita_mudou', { orgao: 'bombeiros' }]]);
        // Os dois corrigidos ao mesmo tempo para o mesmo órgão: um fica, o outro é avisado.
        const dupla = await l.juntas(
          [`select 1 from fiscalizacao_visita where id = any($1::uuid[]) for update`, [[a.id, b.id]]],
          () => l.visitas.corrigir(l.marina, l.CENTRO, a.id, { versao: 2, orgao: 'trabalho' }), () => l.visitas.corrigir(l.marina, l.CENTRO, b.id, { versao: 1, orgao: 'trabalho' }),
        );
        expect(dupla.map((x) => (x.status === 'fulfilled' ? 'ok' : x.reason.response.code)).sort()).toEqual(['JA_ABERTA', 'ok']);
      });

      it('quem é o fiscal: o que não veio fica como está, e vazio não apaga por engano', async () => {
        const { id } = await abrir(l.marina);
        const quem = async () => (await ver(l.marina)).visitas[0].fiscal;
        for (const vazio of [{}, { nome: null, matricula: null }, { nome: '   ' }]) await expect(l.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 1, ...vazio })).rejects.toMatchObject(codigo('DIGA_QUEM_E'));
        await l.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 1, nome: 'Bia Souza' });
        expect(await l.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 2, matricula: '77' })).toEqual({ id, versao: 3 });
        expect(await quem()).toEqual({ nome: 'Bia Souza', matricula: '77' });
        expect(await l.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 1, nome: 'Bia Souza', matricula: '77' })).toEqual({ id, versao: 3 });
        await expect(l.visitas.fiscal(l.sergio, null, id, { versao: 2, nome: 'Outra' })).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
        expect([await l.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 3, nome: null }), await quem()]).toEqual([{ id, versao: 4 }, { nome: null, matricula: '77' }]);
      });

      it('a pergunta e a foto não derrubam o que outra pessoa está escrevendo, não repetem, e têm teto', async () => {
        const { id } = await abrir(l.marina);
        const chave = randomUUID();
        const perguntar = (texto: string, k: string = randomUUID()) => l.visitas.pergunta(l.marina, l.CENTRO, id, { chave: k, texto });
        await perguntar('De quando é a dedetização?', chave);
        await perguntar('De quando é a dedetização?', chave.toUpperCase());
        await expect(perguntar('Outra coisa', chave)).rejects.toMatchObject(codigo('JA_ANOTADA'));
        await expect(perguntar('   ')).rejects.toMatchObject(codigo('SEM_NADA'));
        await l.visitas.foto(l.marina, l.CENTRO, id, outraFoto());
        await expect(l.visitas.foto(l.marina, l.CENTRO, id, undefined)).rejects.toMatchObject(codigo('SEM_FOTO'));
        await expect(l.visitas.foto(l.marina, l.CENTRO, id, { buffer: Buffer.from('oi, isto não é foto nenhuma') })).rejects.toMatchObject(codigo('NAO_E_FOTO'));
        const v = (await ver(l.marina)).visitas[0];
        expect([v.versao, v.perguntas.length, v.fotos.length]).toEqual([1, 1, 1]);
        for (let i = 1; i < MAX_NA_VISITA; i++) {
          await insere(l.pool, 'fiscalizacao_evento', { tenant_id: l.T, visita_id: id, tipo: 'pergunta', texto: `Pergunta ${i}` });
          await insere(l.pool, 'fiscalizacao_foto', { tenant_id: l.T, unidade_id: l.CENTRO, tipo: 'visita', visita_id: id, arquivo: FOTO, mime: 'image/png', bytes: FOTO.length, sha256: String(i).padStart(64, '0') });
        }
        await expect(perguntar('Mais uma')).rejects.toMatchObject(codigo('MUITAS_COISAS'));
        await expect(l.visitas.foto(l.marina, l.CENTRO, id, outraFoto())).rejects.toMatchObject(codigo('MUITAS_FOTOS'));
        // A que já entrou continua valendo, com o teto cheio.
        expect(await perguntar('De quando é a dedetização?', chave)).toEqual({ ok: true });
      });

      it('"Ele saiu agora", e o engano desse toque', async () => {
        const { id } = await abrir(l.marina, 'bombeiros', '10:05');
        expect(await naHora('10:42', () => l.visitas.saiu(l.marina, l.CENTRO, id, { versao: 1, saiu: true }))).toEqual({ id, versao: 2 });
        const v = (await ver(l.marina, '10:50')).visitas[0];
        expect([v.saiu, v.faixas.foi]).toEqual(['10:42', { tom: 'warn', titulo: 'Ele saiu às 10:42', texto: 'Se deixou papel, o prazo já está correndo.' }]);
        // O mesmo toque de novo não muda a hora.
        expect(await naHora('10:55', () => l.visitas.saiu(l.marina, l.CENTRO, id, { versao: 1, saiu: true }))).toEqual({ id, versao: 2 });
        expect((await ver(l.marina, '10:56')).visitas[0].saiu).toBe('10:42');
        expect(await l.visitas.saiu(l.marina, l.CENTRO, id, { versao: 2, saiu: false })).toEqual({ id, versao: 3 });
        expect((await ver(l.marina)).visitas[0].saiu).toBeNull();
        await expect(l.visitas.saiu(l.sergio, null, id, { versao: 2, saiu: true })).rejects.toMatchObject(codigo('MUDOU', { versao: 3 }));
        expect((await l.eventosDaVisita(id)).map((e) => e.tipo)).toEqual(['visita_comecou', 'saiu', 'visita_mudou']);
      });

      it('a visita de ontem que ninguém fechou continua no alto, pedindo que digam como terminou', async () => {
        const { id } = await l.noDia(em('2027-04-07', '17:50'), () => l.visitas.comecar(l.marina, l.CENTRO, { chave: randomUUID(), orgao: 'procon' }));
        const v = (await ver(l.marina)).visitas[0];
        expect([v.id, v.deHoje, v.faixas.foi.titulo]).toEqual([id, false, 'Esta visita ficou aberta']);
        const lista = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
        expect(lista.abertas).toEqual([{ id, lojaId: l.CENTRO, titulo: 'Uma visita ficou aberta: Procon', texto: 'Loja Centro, desde 07/04. Falta dizer como ela terminou.' }]);
      });
    });

    describe('o aviso ao presidente', () => {
      const oAviso = async (id: string, hora: string) => {
        const v = (await ver(l.marina, hora)).visitas.find((x) => x.id === id)!;
        return [v.aviso, v.faixas.chegou.tom, v.faixas.chegou.titulo];
      };
      const entregou = (chave: string, entregas: unknown[], loja = l.CENTRO) =>
        insere(l.pool, 'mister_aviso', { tenant_id: l.T, unidade_id: loja, tipo: 'fiscal_na_loja', chave: `visita:${chave}`, titulo: 'x', entregas: JSON.stringify(entregas) });
      const NAO_SAIU = ['nao_saiu', 'crit', 'O aviso ao presidente não saiu'];
      const AVISANDO = ['avisando', 'info', 'Estou avisando o presidente'];
      const as = (hora: string) => ({ destino: 'presidente', ok: true, em: em(DIA, hora).toISOString() });

      it('a tela diz o que de fato saiu: avisando, avisado às tantas, ou não saiu', async () => {
        const { id } = await abrir(l.marina, 'vigilancia', '14:05');
        expect(await oAviso(id, '14:06')).toEqual(NAO_SAIU);
        await l.comMister(async () => {
          expect([await oAviso(id, '14:06'), await oAviso(id, '14:09')]).toEqual([AVISANDO, NAO_SAIU]);
          // O aviso de outra visita, e o de outro destino, não contam para esta.
          await entregou(randomUUID(), [as('14:05')]);
          await entregou(id, [{ ...as('14:05'), destino: 'tela' }, { ...as('14:05'), ok: false, motivo: 'ninguem_ligado' }]);
          expect(await oAviso(id, '14:06')).toEqual(NAO_SAIU);
          await l.q(`update mister_aviso set entregas = entregas || $2::jsonb where tenant_id = $1 and chave = $3`, [l.T, JSON.stringify([as('14:07')]), `visita:${id}`]);
          expect(await oAviso(id, '14:30')).toEqual(['avisado', 'info', 'Avisei o presidente às 14:07']);
        });
      });

      it('só promete quando alguém recebe: com o aviso desligado, os avisos em pausa ou o Mister fora desta loja, manda ligar na hora', async () => {
        const { id } = await abrir(l.marina, 'vigilancia', '14:05');
        const agora = () => oAviso(id, '14:06');
        await l.comMister(async () => {
          expect(await agora()).toEqual(AVISANDO);
          await insere(l.pool, 'mister_aviso_regra', { tenant_id: l.T, tipo: 'fiscal_na_loja', ligado: false, destinos: ['presidente'] });
          expect(await agora()).toEqual(NAO_SAIU);
          await l.q(`delete from mister_aviso_regra where tenant_id = $1`, [l.T]);
          await l.q(`update mister_vinculo set pausado_em = now() where tenant_id = $1`, [l.T]);
          expect(await agora()).toEqual(NAO_SAIU);
          await l.q(`update mister_vinculo set pausado_em = null where tenant_id = $1`, [l.T]);
          expect(await agora()).toEqual(AVISANDO);
          await insere(l.pool, 'modulo_ativacao', { tenant_id: l.T, unidade_id: l.CENTRO, modulo: 'mister', ativo: false });
          expect(await agora()).toEqual(NAO_SAIU);
        });
        // Se não deu para ler, a tela também não promete, e o resto dela continua.
        const quebrado = jest.spyOn(l.modulos, 'ativo').mockRejectedValue(new Error('sem conexão'));
        await l.comMister(async () => expect(await agora()).toEqual(NAO_SAIU));
        quebrado.mockRestore();
      });

      it('quem veio foi corrigido: o presidente que só soube do primeiro ainda não foi avisado deste', async () => {
        const { id } = await abrir(l.marina, 'procon', '14:05');
        await l.comMister(async () => {
          await entregou(id, [as('14:06')]);
          expect((await oAviso(id, '14:07'))[0]).toBe('avisado');
          await l.noDia(em(DIA, '14:20'), () => l.visitas.corrigir(l.marina, l.CENTRO, id, { versao: 1, orgao: 'vigilancia' }));
          // O tempo conta da correção, e não do começo da visita.
          expect([await oAviso(id, '14:21'), await oAviso(id, '14:24')]).toEqual([AVISANDO, NAO_SAIU]);
          await entregou(`${id}:1`, [as('14:22')]);
          expect(await oAviso(id, '14:30')).toEqual(['avisado', 'info', 'Avisei o presidente às 14:22']);
        });
      });

      it('"Avisar também o advogado": o recado fica pronto para o presidente mandar, e a gerente nem recebe o campo', async () => {
        const { id } = await abrir(l.marina);
        expect('advogado' in (await ver(l.sergio)).visitas[0]).toBe(false);
        const { versao } = await l.ajustes.ver(l.sergio);
        await l.ajustes.salvar(l.sergio, { versao, avisarAdvogado: true, lembrarFotos: false });
        const [dele, dela] = [await ver(l.sergio), await ver(l.marina)];
        expect(dele.visitas[0].advogado).toEqual({
          mensagem: expect.stringContaining('O fiscal da Vigilância está na loja agora (Loja Centro)'), link: expect.stringContaining('5511960000001'), para: { quem: 'advogado', nome: 'Dr. Reis', temWhatsapp: true },
        });
        expect(['advogado' in dela.visitas[0], dela.lembrarFotos]).toEqual([false, false]);
        // "Está na loja agora" deixa de valer quando ele sai, e na visita que ficou aberta de um dia para o outro.
        expect('advogado' in (await l.visitas.ver(l.sergio, null, em('2027-04-09', '09:00'))).visitas[0]).toBe(false);
        await l.visitas.saiu(l.marina, l.CENTRO, id, { versao: 1, saiu: true });
        expect('advogado' in (await ver(l.sergio)).visitas[0]).toBe(false);
        await l.ajustes.salvar(l.sergio, { versao: versao + 1, avisarAdvogado: false, lembrarFotos: true });
      });
    });

    describe('como ela acaba', () => {
      it('"Não deixou": o que ele pediu vira tarefa da loja, e a visita conta como a que só orienta', async () => {
        const { id } = await abrir(l.paulo, 'bombeiros', '10:05');
        const dto = { versao: 1, texto: 'Trocar o extintor da cozinha\n\n Tirar a caixa da porta ', ate: '2027-05-08' };
        expect(await naHora('10:40', () => l.visitas.orientou(l.paulo, l.NORTE, id, dto))).toEqual({ id, versao: 2 });
        expect(await l.visita(id)).toMatchObject({ terminou_como: 'orientou', terminou_por_nome: 'Paulo Reis', saiu_as: '08/04 10:40' });
        const pontos = await l.pontosDe(id);
        expect(pontos.map((p) => [p.texto, p.ate])).toEqual([['Trocar o extintor da cozinha', '2027-05-08'], ['Tirar a caixa da porta', '2027-05-08']]);
        expect(await l.tarefaDe(pontos[0].id)).toMatchObject({ data: '2027-05-08', apagada: false });
        // O presidente vê a visita na lista, e abre; a loja vê o que arrumar e que ele só orientou.
        const lista = (await l.casos.listar(l.sergio, null)) as ListaDoPresidente;
        expect(lista.itens.find((i) => i.id === id)).toMatchObject({ que: 'Só orientou', loja: 'Loja Norte', orgao: 'Bombeiros', papel: 'sem_papel', chegou: '08/04', assunto: 'Trocar o extintor da cozinha; Tirar a caixa da porta' });
        expect((await l.casos.abrir(l.sergio, null, id)).historia).toEqual([
          { quando: '08/04, 10:05', texto: 'Paulo avisou que o fiscal chegou' }, { quando: '08/04, 10:40', texto: 'O fiscal só orientou, sem deixar papel' }, { quando: '08/04, 10:40', texto: 'Paulo pôs 2 coisas na lista da loja' },
        ]);
        const dele = (await l.casos.listar(l.paulo, l.NORTE)) as ListaDoGerente;
        expect([dele.abertas, dele.visitas, dele.pontos.map((p) => p.texto)]).toEqual([
          [], [{ orgao: 'Bombeiros', quando: 'Em 08/04', soOrientou: true }], ['Trocar o extintor da cozinha', 'Tirar a caixa da porta'],
        ]);
        // O mesmo toque de novo é o mesmo; com outra coisa escrita, a pessoa fica sabendo que a primeira valeu.
        expect(await l.visitas.orientou(l.paulo, l.NORTE, id, dto)).toEqual({ id, versao: 2 });
        for (const outro of [{ ...dto, texto: 'Trocar o extintor da cozinha' }, { ...dto, ate: '2027-05-09' }, { versao: 2 }]) await expect(l.visitas.orientou(l.paulo, l.NORTE, id, outro)).rejects.toMatchObject(codigo('VISITA_ACABOU'));
        expect((await l.pontosDe(id)).length).toBe(2);
        // E o próximo papel deste órgão nesta loja já não é a primeira visita.
        const auto = await l.guardar({ loja: l.NORTE, quando: em('2027-04-20', '09:00'), chegou: '2027-04-20', orgao: 'bombeiros', prazoComo: 'dias', prazoQuantos: 30, multa: 100_000 });
        const { antesDePagar } = await l.casos.abrir(l.sergio, null, auto.id, em('2027-04-20', '10:00'));
        expect(antesDePagar!.itens.map((i) => i.detalhe).join(' ')).toContain('nesta loja em 08/04');
      });

      it('ele não pediu nada: a visita acaba sem tarefa nenhuma', async () => {
        const { id } = await abrir(l.marina, 'prefeitura');
        const ruins: [any, string][] = [
          [{ ate: '2027-05-08' }, 'SEM_NADA'], [{ texto: 'x', ate: '2027-04-07' }, 'ATE_ANTES'], [{ texto: Array.from({ length: 11 }, (_, i) => `Coisa ${i}`).join('\n') }, 'MUITAS_COISAS'], [{ texto: 'a'.repeat(201) }, 'TEXTO_COMPRIDO'],
        ];
        for (const [d, code] of ruins) await expect(l.visitas.orientou(l.marina, l.CENTRO, id, { versao: 1, ...d })).rejects.toMatchObject(codigo(code));
        expect((await l.visita(id)).terminou_em).toBeNull();
        await l.visitas.orientou(l.marina, l.CENTRO, id, { versao: 1 });
        expect([await l.pontosDe(id), await l.caso(id)]).toEqual([[], expect.objectContaining({ sem_papel: true, assunto: null, visita_id: id, papel_id: null })]);
        const naLista = async () => ((await l.casos.listar(l.sergio, null)) as ListaDoPresidente).itens.find((i) => i.id === id);
        expect(await naLista()).toMatchObject({ assunto: null, situacao: 'fim', nota: 'Não pediu nada' });
        // O presidente que a tira da lista desfaz a visita: ela deixa de contar.
        await l.papeis.descartar(l.sergio, null, id, 1);
        const daPrefeitura = ((await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente).visitas!.filter((v) => v.orgao === 'Prefeitura');
        expect([(await l.visita(id)).terminou_como, await naLista(), daPrefeitura]).toEqual(['engano', undefined, []]);
      });

      it('ele deixou papel: a foto fecha a visita com a loja e o órgão dela, e a segunda foto é outro papel', async () => {
        const { id } = await abrir(l.paulo, 'vigilancia', '14:05');
        await naHora('14:42', () => l.visitas.saiu(l.paulo, l.NORTE, id, { versao: 1, saiu: true }));
        const papel = await naHora('14:43', () => l.mandar(l.paulo, { recebidoDia: DIA, recebidoHora: '14:40', visitaId: id }));
        expect(await l.visita(id)).toMatchObject({ terminou_como: 'papel', saiu_as: '08/04 14:42' });
        expect(await l.caso(papel)).toMatchObject({ visita_id: id, orgao: 'vigilancia', unidade_id: l.NORTE, recebido_hora: '14:40:00' });
        expect((await ver(l.paulo)).visitas).toEqual([]);
        const outro = await naHora('14:50', () => l.mandar(l.paulo, { recebidoDia: DIA, visitaId: id }, umPapel()));
        expect(await l.caso(outro)).toMatchObject({ visita_id: null, orgao: 'vigilancia', unidade_id: l.NORTE });
        // A história do papel começa na chegada do fiscal.
        expect((await l.casos.abrir(l.sergio, null, papel)).historia.map((h) => h.texto)).toEqual(['Paulo avisou que o fiscal chegou', 'O fiscal foi embora', 'Paulo mandou o papel']);
      });

      it('"Foi engano": some das listas e não conta como visita; o mesmo órgão pode chegar de novo', async () => {
        const { id } = await abrir(l.marina, 'balanca');
        await expect(l.visitas.engano(l.marina, l.CENTRO, id, 9)).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
        expect(await l.visitas.engano(l.marina, l.CENTRO, id, 1)).toEqual({ id, versao: 2 });
        expect(await l.visitas.engano(l.marina, l.CENTRO, id, 1)).toEqual({ id, versao: 2 });
        expect(await l.visita(id)).toMatchObject({ terminou_como: 'engano', saiu_em: null });
        expect([(await ver(l.marina)).visitas, await l.caso(id)]).toEqual([[], undefined]);
        const lista = (await l.casos.listar(l.marina, l.CENTRO)) as ListaDoGerente;
        expect([lista.abertas, lista.visitas!.some((v) => v.orgao === 'Fiscal da balança')]).toEqual([[], false]);
        expect((await abrir(l.marina, 'balanca')).id).not.toBe(id);
      });

      it('depois que ela acabou, nada mais entra, e quem estava com a tela velha é avisado', async () => {
        const { id } = await abrir(l.marina, 'procon');
        await l.visitas.orientou(l.marina, l.CENTRO, id, { versao: 1 });
        const acabou = codigo('VISITA_ACABOU');
        await expect(l.visitas.corrigir(l.sergio, null, id, { versao: 2, orgao: 'bombeiros' })).rejects.toMatchObject(acabou);
        await expect(l.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 2, nome: 'Ana' })).rejects.toMatchObject(acabou);
        await expect(l.visitas.pergunta(l.marina, l.CENTRO, id, { chave: randomUUID(), texto: 'x' })).rejects.toMatchObject(acabou);
        await expect(l.visitas.foto(l.marina, l.CENTRO, id, outraFoto())).rejects.toMatchObject(acabou);
        await expect(l.visitas.saiu(l.marina, l.CENTRO, id, { versao: 2, saiu: false })).rejects.toMatchObject(acabou);
        await expect(l.visitas.engano(l.marina, l.CENTRO, id, 2)).rejects.toMatchObject(acabou);
      });

      it('um diz que ele só orientou e o outro que foi engano, juntos: vale o primeiro', async () => {
        const { id } = await abrir(l.marina, 'trabalho');
        const dupla = await l.juntas(
          [`select 1 from fiscalizacao_visita where id = $1 for update`, [id]], () => l.visitas.orientou(l.marina, l.CENTRO, id, { versao: 1 }), () => l.visitas.engano(l.sergio, null, id, 1),
        );
        expect(dupla.map((x) => (x.status === 'fulfilled' ? 'ok' : x.reason.response.code)).sort()).toEqual(['VISITA_ACABOU', 'ok']);
        expect((await l.visita(id)).versao).toBe(2);
      });
    });

    it('a visita de outra loja ou de outra empresa não existe, em porta nenhuma', async () => {
      const { id } = await abrir(l.marina);
      const nao = codigo('VISITA_NAO_ENCONTRADA');
      for (const [u, loja] of [[l.paulo, l.NORTE], [l.vizinha, null], [l.vizinho, l.DA_OUTRA], [l.sergio, l.NORTE]] as [AuthUser, string | null][]) {
        expect((await l.visitas.ver(u, loja)).visitas).toEqual([]);
        await expect(l.visitas.corrigir(u, loja, id, { versao: 1, orgao: 'procon' })).rejects.toMatchObject(nao);
        await expect(l.visitas.fiscal(u, loja, id, { versao: 1, nome: 'x' })).rejects.toMatchObject(nao);
        await expect(l.visitas.pergunta(u, loja, id, { chave: randomUUID(), texto: 'x' })).rejects.toMatchObject(nao);
        await expect(l.visitas.foto(u, loja, id, outraFoto())).rejects.toMatchObject(nao);
        await expect(l.visitas.saiu(u, loja, id, { versao: 1, saiu: true })).rejects.toMatchObject(nao);
        await expect(l.visitas.orientou(u, loja, id, { versao: 1 })).rejects.toMatchObject(nao);
        await expect(l.visitas.engano(u, loja, id, 1)).rejects.toMatchObject(nao);
        await expect(l.papeis.mandar(u, loja, { recebidoDia: DIA, visitaId: id }, [umPapel()])).rejects.toMatchObject(nao);
      }
      await expect(l.visitas.ver(l.suporte, null)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
      await expect(l.visitas.engano(l.marina, l.CENTRO, 'nada-disso', 1)).rejects.toMatchObject(nao);
      expect(await l.visita(id)).toMatchObject({ versao: 1, terminou_em: null });
    });

    it('com a separação por empresa ligada no banco, a visita inteira segue igual', async () => {
      const noAr = l.comoNoAr;
      await comEmpresaNoBanco(l.T, async () => {
        const { id } = await noAr.visitas.comecar(l.marina, l.CENTRO, { chave: randomUUID(), orgao: 'vigilancia' });
        await noAr.visitas.fiscal(l.marina, l.CENTRO, id, { versao: 1, nome: 'Ana' });
        await noAr.visitas.pergunta(l.marina, l.CENTRO, id, { chave: randomUUID(), texto: 'E o laudo?' });
        await noAr.visitas.foto(l.marina, l.CENTRO, id, outraFoto());
        expect(await noAr.visitas.ver(l.marina, l.CENTRO)).toEqual(await l.visitas.ver(l.marina, l.CENTRO));
        expect(await noAr.visitas.orientou(l.marina, l.CENTRO, id, { versao: 2, texto: 'Pôr a tampa no lixo' })).toEqual({ id, versao: 3 });
      });
      expect((await comEmpresaNoBanco(l.OUTRA, () => l.comBarreira.visitas.ver(l.sergio, null))).visitas).toEqual([]);
    });
  });
}
