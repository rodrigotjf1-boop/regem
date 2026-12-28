import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { FOTO, HOJE, LojaDeTeste, PIN, abrirALoja, celular, codigo, em, insere, novo } from './a-loja-de-teste.teste-spec';
import { LINHA_DO_CASO, comPerfil, eventosDoCaso, ha, haPouco, oCaso, oCelular, semAparelho, semCasos } from './caso-de-teste.teste-spec';
import type { CasoDaGerencia, CasoDoPresidente } from './casos-leitura.service';
import type { NovoCasoDto } from './dto/casos.dto';
import type { ListaDaGerencia, ListaDoPresidente } from './pedidos-leitura.service';
import { GRUPOS, SEM_ALCANCE } from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SE VAZAR, com o banco (CD3), do abrir aos passos: o caso que nasce uma vez só, com o número da fila dos pedidos; o que o acesso alcançava, contado
// no dia; os passos pelos serviços de verdade, com o "feito" que sai do banco; e o que o gerente nunca recebe. A decisão e o que sai da loja estão
// em `casos-decisao-pg.teste-spec.ts`.

export function provaDosCasos(url: () => string): void {
  describe('se vazar: o caso e os passos', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    beforeEach(async () => {
      await semCasos(l);
      await l.q(`delete from dados_pedido where tenant_id = $1`, [l.T]);
    });

    const abrir = (d: NovoCasoDto, u: AuthUser = l.paulo, unidade: string | null = null, agora = HOJE) => l.casos.abrir(u, unidade, d, agora);
    /** Um caso da Loja Centro, aberto pelo presidente. */
    const naCentro = (d: Partial<NovoCasoDto> = {}) => abrir(oCelular({ lojaId: l.CENTRO, ...d }));
    const ver = async (id: string, agora = HOJE) => (await l.casosLeitura.ver(l.paulo, null, id, agora)) as CasoDoPresidente;
    const daMarina = async (id: string, u: AuthUser = l.marina, agora = HOJE) => (await l.casosLeitura.ver(u, l.CENTRO, id, agora)) as CasoDaGerencia;
    const oPasso = async (id: string, passo: string, agora = new Date()) => (await ver(id, agora)).passos.find((p) => p.id === passo);
    const quantosCasos = async () => (await l.q(`select count(*)::int as n from dados_caso where tenant_id = $1`, [l.T]))[0].n;
    const aparelho = async (nome: string, unidadeId: string | null = l.CENTRO, d: Record<string, unknown> = {}): Promise<string> =>
      (await insere(l.pool, 'equipamento', { tenant_id: l.T, unidade_id: unidadeId, tipo: 'pdv', nome, token: randomUUID(), ...d })).id;
    const comoFoi = (r: PromiseSettledResult<any>[]) => r.map((x) => (x.status === 'fulfilled' ? 'ok' : x.reason?.getResponse?.()?.code)).sort();

    describe('abrir', () => {
      it('nasce com o que a loja contou, o número da fila dos pedidos e uma linha no registro', async () => {
        const p = await l.pedidos.criar(l.marina, l.CENTRO, novo(), HOJE);
        const r = await abrir(oCelular({ lojaId: l.NORTE, usavaId: l.paulo.colaboradorId, whatsappNele: true, descricao: '  Levaram   da bancada. ' }));
        const q = await l.pedidos.criar(l.marina, l.CENTRO, novo({ nome: 'Gil Reis' }), HOJE);
        expect([r.numero - p.numero, q.numero - p.numero, r.versao]).toEqual([1, 2, 1]);
        const c = await oCaso(l, r.id);
        expect(c).toMatchObject({
          unidade_id: l.NORTE, loja_nome: 'Loja Norte', o_que: 'aparelho', aparelho: 'celular', como: 'furtado', descricao: 'Levaram da bancada.', usava_id: l.paulo.colaboradorId, usava_nome: 'Paulo Reis',
          usava_pin_sha256: null, equipamento_id: null, whatsapp_nele: true, fotos_nele: null, decisao: null, criado_por: l.paulo.colaboradorId, criado_por_nome: 'Paulo Reis', versao: 1,
        });
        expect([c.foi_em, c.soube_em].map((x) => new Date(x))).toEqual([em('2027-05-18', '21:50'), em('2027-05-18', '22:05')]);
        expect(await eventosDoCaso(l, r.id)).toEqual([{ tipo: 'abriu', por_id: l.paulo.colaboradorId, por_nome: 'Paulo Reis', detalhe: {} }]);
        expect(await l.trilha(r.id)).toEqual([
          { acao: 'dados.caso_abriu', tipo: 'lgpd', actor_id: l.paulo.colaboradorId, actor_perfil: 'presidente', unidade_id: l.NORTE, detalhe: { numero: r.numero, oQue: 'aparelho' } },
        ]);
      });

      it('a mesma tentativa, repetida ou cruzada, abre um caso só; com outros fatos, ou de outra pessoa, é outro diálogo', async () => {
        await insere(l.pool, 'dados_ajuste', { tenant_id: l.T });
        const caio = await l.equipe('Caio Moura', l.CENTRO);
        const d = oCelular({ lojaId: l.CENTRO, usavaId: caio });
        const cruzadas = await l.juntas(['select 1 from dados_ajuste where tenant_id = $1 for update', [l.T]], () => abrir(d), () => abrir(d));
        expect(comoFoi(cruzadas)).toEqual(['ok', 'ok']);
        const [a, b] = cruzadas.map((x: any) => x.value);
        expect(b).toEqual(a);
        expect([await quantosCasos(), (await eventosDoCaso(l, a.id)).length, (await l.trilha(a.id)).length]).toEqual([1, 1, 1]);
        // Quem usava saiu da loja entre um toque e o outro: a repetição ainda é a repetição.
        await l.q(`update colaborador set status = 'desligado', deleted_at = now() where id = $1`, [caio]);
        expect(await abrir(d)).toEqual(a);
        await expect(abrir({ ...d, foiHora: '21:40' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        await expect(abrir({ ...d, lojaId: l.NORTE })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        await expect(abrir({ ...d, como: 'perdido' })).rejects.toMatchObject(codigo('CHAVE_USADA'));
        await expect(abrir(d, l.sonia)).rejects.toMatchObject(codigo('CHAVE_USADA'));
        expect((await l.q(`select proximo_numero from dados_ajuste where tenant_id = $1`, [l.T]))[0].proximo_numero).toBe(a.numero + 1);
      });

      it('recusa com o motivo antes de gravar', async () => {
        const daOutra = await l.equipe('Rui Lima', l.DA_OUTRA, { tenantId: l.OUTRA });
        const [doNorte, impressora, doTotem] = [await aparelho('Balcão do Norte', l.NORTE), await aparelho('Cozinha', l.CENTRO, { tipo: 'impressora' }), await aparelho('Totem', l.CENTRO, { tipo: 'totem', integrador: 'gogem' })];
        const casos: [NovoCasoDto, number, string][] = [
          [{ ...oCelular(), aparelho: undefined }, 400, 'QUAL_APARELHO'], [{ ...oCelular(), como: undefined }, 400, 'QUAL_APARELHO'],
          [semAparelho('whatsapp', { aparelho: 'celular' }), 400, 'NAO_CABE'], [semAparelho('whatsapp', { usavaId: l.paulo.colaboradorId }), 400, 'NAO_CABE'], [semAparelho('outro', { whatsappNele: false, descricao: 'x y z' }), 400, 'NAO_CABE'],
          [oCelular({ dados: ['clientes'] }), 400, 'NAO_CABE'], [oCelular({ quantas: 5 }), 400, 'NAO_CABE'], [semAparelho('whatsapp', { quantas: 5 }), 400, 'NAO_CABE'],
          [semAparelho('outro'), 400, 'CONTE_O_QUE_HOUVE'], [semAparelho('outro', { descricao: '  \n ' }), 400, 'CONTE_O_QUE_HOUVE'],
          [oCelular({ foiHora: undefined }), 400, 'FALTA_A_HORA'], [oCelular({ foiDia: undefined }), 400, 'FALTA_A_HORA'],
          [oCelular({ soubeDia: '2027-05-19', soubeHora: '09:25' }), 400, 'HORA_INVALIDA'], [oCelular({ foiDia: '2027-05-18', foiHora: '22:06' }), 400, 'HORA_INVALIDA'],
          [oCelular({ foiDia: undefined, foiHora: undefined, soubeDia: '2022-05-18' }), 400, 'HORA_INVALIDA'], [oCelular({ foiDia: '1999-12-31' }), 400, 'HORA_INVALIDA'],
          [oCelular({ usavaId: daOutra }), 404, 'PESSOA_NAO_ENCONTRADA'], [oCelular({ equipamentoId: doNorte }), 404, 'APARELHO_NAO_ENCONTRADO'], [oCelular({ equipamentoId: impressora }), 404, 'APARELHO_NAO_ENCONTRADO'],
          [oCelular({ equipamentoId: doTotem }), 404, 'APARELHO_NAO_ENCONTRADO'], [oCelular({ lojaId: l.DA_OUTRA }), 404, 'LOJA_NAO_ENCONTRADA'],
        ];
        for (const [d, status, code] of casos) {
          const e: any = await abrir({ lojaId: l.CENTRO, ...d }).then(() => null, (x) => x);
          const { chave: _, ...oQue } = d;
          expect([oQue, e?.getStatus?.(), e?.getResponse?.().code]).toEqual([oQue, status, code]);
        }
        await expect(abrir(oCelular())).rejects.toMatchObject(codigo('ESCOLHA_A_LOJA'));
        expect([await quantosCasos(), (await l.q(`select 1 from dados_ajuste where tenant_id = $1`, [l.T])).length]).toEqual([0, 0]);
      });

      it('o gerente abre o da loja dele, com quem é dela; o suporte da DMS não abre nem lê', async () => {
        const [caio, bia] = [await l.equipe('Caio Dias', l.CENTRO), await l.equipe('Bia Rocha', l.NORTE)];
        const r = await abrir(oCelular({ usavaId: caio }), l.marina, l.CENTRO);
        expect(await oCaso(l, r.id)).toMatchObject({ unidade_id: l.CENTRO, criado_por_nome: 'Marina Alves', usava_nome: 'Caio Dias' });
        await expect(abrir(oCelular({ lojaId: l.NORTE }), l.marina, l.CENTRO)).rejects.toMatchObject(codigo('LOJA_NAO_ENCONTRADA'));
        await expect(abrir(oCelular({ usavaId: bia }), l.marina, l.CENTRO)).rejects.toMatchObject(codigo('PESSOA_NAO_ENCONTRADA'));
        // O presidente escolhe qualquer um da empresa: ele usa o Regem nas duas lojas.
        await expect(naCentro({ usavaId: bia })).resolves.toMatchObject({ versao: 1 });

        const balcao = await aparelho('Balcão');
        await expect(abrir(oCelular({ equipamentoId: balcao }), comPerfil(l.marina, { servidor: false }), l.CENTRO)).rejects.toMatchObject(codigo('SEM_APARELHOS'));
        await expect(abrir(oCelular({ equipamentoId: balcao }), comPerfil(l.marina), l.CENTRO)).resolves.toMatchObject({ versao: 1 });

        for (const u of [l.suporte, { ...l.suporte, categoria: 'suporte' } as AuthUser]) {
          await expect(abrir(oCelular({ lojaId: l.CENTRO }), u)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
          await expect(l.casosLeitura.listar(u, null, HOJE)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
          await expect(l.casosLeitura.opcoes(u, null, l.CENTRO, HOJE)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
          await expect(l.casosLeitura.ver(u, null, r.id, HOJE)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
        }
        // O de outra loja e o de outra empresa respondem como o que não existe.
        await expect(l.casosLeitura.ver(l.nilo, l.NORTE, r.id, HOJE)).rejects.toMatchObject(codigo('CASO_NAO_ENCONTRADO'));
        await expect(l.casosLeitura.ver(l.vizinho, null, r.id, HOJE)).rejects.toMatchObject(codigo('CASO_NAO_ENCONTRADO'));
        for (const id of ['x', randomUUID()]) await expect(l.casosLeitura.ver(l.paulo, null, id, HOJE)).rejects.toMatchObject(codigo('CASO_NAO_ENCONTRADO'));
      });

      it('as escolhas do diálogo: a equipe e os aparelhos da loja, o que foi desligado há poucos dias, e agora no relógio dela', async () => {
        const nomes = ['Balcão A', 'Caixa rápido', 'Servidor'];
        await aparelho(nomes[1]);
        await aparelho(nomes[2], null, { tipo: 'servidor_local' });
        await aparelho(nomes[0], l.CENTRO, { ativo: false, revogado_em: new Date(Date.now() - 86_400_000) });
        await aparelho('Velho', l.CENTRO, { ativo: false, revogado_em: new Date(Date.now() - 30 * 86_400_000) });
        await aparelho('Do Norte', l.NORTE);
        const r = await l.casosLeitura.opcoes(l.paulo, null, l.CENTRO, HOJE);
        expect([r.lojaId, r.hoje, r.hora, r.avisa]).toEqual([l.CENTRO, '2027-05-19', '09:20', null]);
        const dela = r.aparelhos.filter((a) => nomes.includes(a.nome));
        expect(dela.map((a) => a.nome)).toEqual(['Caixa rápido', 'Servidor', 'Balcão A']);
        expect(dela.map((a) => a.detalhe.replace(/\d\d\/\d\d(\/\d{4})?$/, 'DIA'))).toEqual(['Terminal de PDV', 'Servidor local', 'Terminal de PDV · desligado em DIA']);
        expect(r.aparelhos.some((a) => ['Velho', 'Do Norte'].includes(a.nome))).toBe(false);
        expect(r.equipe.map((p) => p.nome)).toEqual(expect.arrayContaining(['Paulo Reis', 'Marina Alves', 'Nilo Ramos']));
        expect(r.equipe.filter((p) => p.voce).map((p) => p.nome)).toEqual(['Paulo Reis']);
        // Quem não abre "Servidor local" não recebe a lista de aparelhos; e o gerente só vê a equipe que é dele.
        const daGerente = await l.casosLeitura.opcoes(comPerfil(l.marina, { servidor: false }), l.CENTRO, undefined, HOJE);
        expect([daGerente.aparelhos, daGerente.equipe.some((p) => p.nome === 'Nilo Ramos')]).toEqual([[], false]);
        expect((await l.casosLeitura.opcoes(comPerfil(l.marina), l.CENTRO, undefined, HOJE)).aparelhos.length).toBeGreaterThan(0);
      });
    });

    describe('o que o acesso alcançava', () => {
      /** O que se gravou da conta, no nome que o código usa. */
      const alcance = async (id: string) => {
        const c = await oCaso(l, id);
        return {
          grupos: c.alcance_grupos, clientes: c.alcance_clientes, conversas: c.alcance_conversas, saude: c.alcance_saude, equipe: c.alcance_equipe, candidatos: c.alcance_candidatos,
          notas: c.alcance_notas, idade: c.alcance_idade, dito: c.alcance_dito,
        };
      };
      const contar = async (tabela: string, onde = 'true') => (await l.q(`select count(*)::int as n from ${tabela} where tenant_id = $1 and ${onde}`, [l.T]))[0].n;

      it('conta no banco, na hora de abrir: tudo para o presidente, e só o da loja para quem é dela', async () => {
        for (const nome of ['Bruna Teles', 'Gil Reis', 'Rosa Pires']) await l.cliente(nome, celular());
        await insere(l.pool, 'cliente', { tenant_id: l.T, nome: null, telefone: null });
        await l.cliente('Da outra', celular(), l.OUTRA);
        const [a, b] = [celular(), celular()];
        for (const [telefone, direcao, texto] of [[a, 'entrada', 'oi'], [a, 'entrada', 'Tenho ALERGIA a camarão'], [b, 'entrada', 'cadê meu pedido?'], [b, 'saida', 'O prato não tem alérgeno.']]) {
          await insere(l.pool, 'whatsapp_mensagem', { tenant_id: l.T, telefone: `55${telefone}`, direcao, tipo: 'text', texto });
        }
        const [doCentro, doNorte] = [await l.equipe('Ana Souza', l.CENTRO), await l.equipe('Davi Nunes', l.NORTE)];
        await l.equipe('Já Saiu', l.CENTRO, { saiu: true });
        const [talita, jorge] = [await l.candidato('Talita Sousa', celular(), l.CENTRO), await l.candidato('Jorge Melo', celular(), l.NORTE)];
        const contratada = await l.candidato('Ana Souza', celular(), l.CENTRO);
        await l.semTravas(async (c) => {
          await c.query(`update candidato set colaborador_id = $2 where id = $1`, [contratada, doCentro]);
          await c.query(`update candidato set nascimento = '2010-01-01' where id = $1`, [talita]);
          await c.query(`update candidato set nascimento = '1990-01-01' where id = $1`, [jorge]);
          await insere(c, 'colaborador_dados_pessoais', { colaborador_id: doNorte, tenant_id: l.T, data_nascimento: '1960-05-19' });
          let numero = 900;
          for (const [unidade_id, cpf, d] of [[l.CENTRO, '52998224725', {}], [l.NORTE, '11144477735', {}], [l.CENTRO, null, {}], [l.CENTRO, '39053344705', { status: 'rejeitada' }]] as [string, string | null, object][]) {
            const comanda = randomUUID();
            await insere(c, 'comanda', { id: comanda, tenant_id: l.T, unidade_id, status: 'fechada', total: 10, cpf });
            await insere(c, 'nota_fiscal', { tenant_id: l.T, unidade_id, comanda_id: comanda, serie: 1, numero: ++numero, status: 'autorizada', emitida_em: HOJE, simulada: false, ...d });
          }
        });
        const daEmpresa = await contar('colaborador', 'deleted_at is null');
        const daCentro = await contar('colaborador', `deleted_at is null and (unidade_id = '${l.CENTRO}' or unidade_id is null)`);
        expect(await alcance((await naCentro({ usavaId: l.paulo.colaboradorId, whatsappNele: true })).id)).toEqual({
          ...SEM_ALCANCE, grupos: [...GRUPOS], clientes: 3, conversas: 2, saude: 1, equipe: daEmpresa, candidatos: 2, notas: 2, idade: 2,
        });
        // A gerente abre os clientes (que são da empresa inteira) e, do resto, só o da loja dela. As notas, o perfil dela não abre: nulo, e não zero.
        const daGerente = await alcance((await naCentro({ usavaId: l.marina.colaboradorId })).id);
        expect(daGerente).toMatchObject({ grupos: ['clientes', 'conversas', 'equipe', 'candidatos'], clientes: 3, equipe: daCentro, candidatos: 1, notas: null });
        const [soNotas] = await l.q(`insert into perfil_acesso (tenant_id, nome, nivel, permissoes) values ($1, 'Só as notas', 'execucao', '{"fiscal": true}') returning id`, [l.T]);
        await l.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [doCentro, soNotas.id]);
        expect(await alcance((await naCentro({ usavaId: doCentro })).id)).toEqual({ ...SEM_ALCANCE, grupos: ['notas'], notas: 1 });
        // Ninguém entrava no Regem nele, e o WhatsApp estava: só as conversas.
        expect(await alcance((await naCentro({ whatsappNele: true })).id)).toEqual({ ...SEM_ALCANCE, grupos: ['conversas'], conversas: 2, saude: 1 });
        // O terminal de ponto mostra a equipe, mesmo sem ninguém escolhido.
        expect(await alcance((await naCentro({ equipamentoId: await aparelho('Ponto', l.CENTRO, { tipo: 'terminal_ponto' }) })).id)).toMatchObject({ grupos: ['equipe'], clientes: null, equipe: daCentro });
        // Sem nada escolhido, ninguém sabe: nulo, e nunca zero.
        expect(await alcance((await naCentro()).id)).toEqual({ ...SEM_ALCANCE, grupos: [] });
        expect(await alcance((await abrir(semAparelho('whatsapp', { lojaId: l.CENTRO }))).id)).toEqual({ ...SEM_ALCANCE, grupos: ['conversas'], conversas: 2, saude: 1 });
        // O que foi à pessoa errada é uma parte da base, e quem abriu é que sabe qual.
        const errado = await abrir(semAparelho('pessoa_errada', { lojaId: l.CENTRO, dados: ['equipe', 'clientes'], quantas: 14 }));
        expect(await alcance(errado.id)).toEqual({ ...SEM_ALCANCE, grupos: ['clientes', 'equipe'], dito: 14 });
      });
    });

    describe('o que o gerente recebe', () => {
      it('os passos da loja dele, e nada do que é do presidente, em nenhuma das leituras', async () => {
        await l.cliente('Bruna Teles', celular());
        const r = await naCentro({ usavaId: l.paulo.colaboradorId, whatsappNele: true });
        await l.casos.responder(l.paulo, null, r.id, { versao: 1, respostas: { prejudicar: 'sim' } }, HOJE);
        const daGerencia = await daMarina(r.id);
        expect(Object.keys(daGerencia).sort()).toEqual(['anexos', 'aparelho', 'cabeca', 'dias', 'faixa', 'fotos', 'id', 'numero', 'papel', 'passos', 'quemUsava', 'titulo', 'versao']);
        expect(daGerencia).toMatchObject({
          papel: 'gerente', titulo: 'Celular furtado', cabeca: 'Loja Centro · terça, 18/05, às 22:05 · Paulo', faixa: { titulo: 'O celular da loja sumiu', texto: 'Faça nesta ordem. Quem abriu o caso foi o presidente.' },
          quemUsava: { nome: 'Paulo Reis', voce: false }, fotos: { tem: null }, dias: { hoje: '2027-05-19', hora: '09:20', desde: '2027-05-18' },
        });
        expect(daGerencia.passos[0]).toMatchObject({ id: 'equipe', titulo: 'A equipe está bem?' });
        expect(daGerencia.passos.find((p) => p.id === 'sessoes')).toMatchObject({ botao: null, marca: 'Com o presidente' });
        // Nem o prazo, nem a conta, nem a pergunta, nem a palavra: o servidor não manda.
        const tudo = JSON.stringify([daGerencia, await l.casosLeitura.listar(l.marina, l.CENTRO, HOJE), await l.leitura.listar(l.marina, l.CENTRO, {}, HOJE)]);
        expect(tudo).not.toMatch(/ANPD|DMS|ecid|vis(ar|e) as pessoas|Último dia|20\/05|21\/05|cliente|prejudic|advogado|rascunho|registro/);

        const lista = await l.casosLeitura.listar(l.marina, l.CENTRO, HOJE);
        expect(lista).toMatchObject({ papel: 'gerente', casos: [{ id: r.id, numero: r.numero, titulo: 'Celular furtado', loja: 'Loja Centro', quando: 'terça, 18/05', pede: 'Faltam 5 passos', tom: 'crit' }] });
        expect(lista.lojas.map((x) => x.id)).toEqual([l.CENTRO]);
        expect((await l.casosLeitura.listar(l.nilo, l.NORTE, HOJE)).casos).toEqual([]);
        expect(((await l.leitura.listar(l.marina, l.CENTRO, {}, HOJE)) as ListaDaGerencia).casos).toEqual([{ id: r.id, nome: 'Celular furtado, Loja Centro', texto: 'Faltam 5 passos' }]);
      });

      it('com os passos prontos, o caso sai do que pede a ela e fica 30 dias na lista', async () => {
        const r = await abrir(semAparelho('pessoa_errada', { lojaId: l.CENTRO }));
        await l.casos.passo(l.marina, l.CENTRO, r.id, { versao: 1, passo: 'pedir_apagar', dia: '2027-05-19', hora: '09:00' }, undefined, HOJE);
        await l.casos.passo(l.marina, l.CENTRO, r.id, { versao: 2, passo: 'tirar_acesso', dia: '2027-05-19', hora: '09:10' }, undefined, HOJE);
        await l.semTravas(async (c) => {
          await c.query(`update dados_caso set criado_em = $2 where id = $1`, [r.id, HOJE]);
        });
        expect((await daMarina(r.id)).faixa).toEqual({ tom: 'ok', titulo: 'Os passos estão feitos', texto: 'O resto é com o presidente.' });
        expect(((await l.leitura.listar(l.marina, l.CENTRO, {}, HOJE)) as ListaDaGerencia).casos).toEqual([]);
        const naLista = async (agora: Date) => (await l.casosLeitura.listar(l.marina, l.CENTRO, agora)).casos.map((c) => [c.pede, c.tom]);
        expect(await naLista(em('2027-06-17', '09:00'))).toEqual([['Os passos estão feitos', 'ok']]);
        expect(await naLista(em('2027-06-19', '09:00'))).toEqual([]);
      });
    });

    describe('em Pedidos', () => {
      it('o presidente vê a faixa do caso, o que ele pede e os dias dele junto com os dos pedidos, na ordem', async () => {
        const lista = async (agora = HOJE) => (await l.leitura.listar(l.paulo, null, {}, agora)) as ListaDoPresidente;
        expect((await lista()).casos).toEqual({ faixa: null, pede: [] });
        await l.pedidos.criar(l.marina, l.CENTRO, novo({ dia: '2027-05-06' }), HOJE);
        const norte = await abrir(oCelular({ lojaId: l.NORTE }));
        const centro = await abrir(semAparelho('whatsapp', { lojaId: l.CENTRO, soubeDia: '2027-05-17', soubeHora: '10:00' }));
        const r = await lista();
        // O que vence primeiro vai na faixa: o da Loja Centro, que ela soube na segunda.
        expect(r.casos.faixa).toEqual({ tom: 'crit', titulo: 'Decida hoje se avisa as pessoas', texto: 'O WhatsApp da Loja Centro foi clonado. O último dia é quinta, 20/05.' });
        expect(r.casos.pede).toEqual([
          { id: centro.id, nome: 'WhatsApp clonado, Loja Centro', texto: 'Decidir se avisa, hoje' }, { id: norte.id, nome: 'Celular furtado, Loja Norte', texto: 'Decidir se avisa, até amanhã' },
        ]);
        // No mesmo dia, o que vence vem antes do dia seguro; e, empatado, o caso antes do pedido.
        expect(r.dias.map((d) => [d.dia, d.qual, d.texto])).toEqual([
          ['quarta, 19/05', 'Dia seguro', 'WhatsApp clonado, Loja Centro'], ['quinta, 20/05', 'Último dia', 'WhatsApp clonado, Loja Centro'], ['quinta, 20/05', 'Dia seguro', 'Celular furtado, Loja Norte'],
          ['sexta, 21/05', 'Último dia', 'Celular furtado, Loja Norte'], ['sexta, 21/05', 'Último dia', 'Bruna Teles, Loja Centro'],
        ]);
        expect(new Set(r.dias.map((d) => `${d.id}-${d.qual}`)).size).toBe(r.dias.length);
        // A loja escolhida em cima vale também para os casos.
        expect(((await l.leitura.listar(l.paulo, l.NORTE, {}, HOJE)) as ListaDoPresidente).casos.pede.map((x) => x.id)).toEqual([norte.id]);
        expect(((await l.leitura.listar(l.vizinho, null, {}, HOJE)) as ListaDoPresidente).casos).toEqual({ faixa: null, pede: [] });
      });

      it('a lista de casos do presidente: o que vence primeiro em cima, e o guardado embaixo com a data até quando fica', async () => {
        const [a, b] = [await naCentro(), await abrir(semAparelho('whatsapp', { lojaId: l.NORTE, soubeDia: '2027-05-14' }))];
        const c = await naCentro({ foiDia: '2027-05-10', soubeDia: '2027-05-11' });
        await l.casos.naoAvisar(l.paulo, null, c.id, { versao: 1, motivo: 'O aparelho voltou no mesmo dia.', pin: PIN }, HOJE);
        const r = await l.casosLeitura.listar(l.paulo, null, HOJE);
        expect(r.lojas).toEqual([{ id: l.CENTRO, nome: 'Loja Centro', hoje: '2027-05-19', hora: '09:20' }, { id: l.NORTE, nome: 'Loja Norte', hoje: '2027-05-19', hora: '09:20' }]);
        expect(r.casos.map((x) => [x.id, x.pede, x.tom])).toEqual([
          [b.id, 'Decidir se avisa, hoje', 'crit'], [a.id, 'Decidir se avisa, até amanhã', 'crit'], [c.id, 'Guardado até 19/05/2032', 'neu'],
        ]);
      });
    });

    describe('os passos que a loja marca', () => {
      const passo = (id: string, versao: number, d: Record<string, unknown>, foto?: Buffer, u: AuthUser = l.marina, agora = HOJE) =>
        l.casos.passo(u, l.CENTRO, id, { versao, dia: '2027-05-19', hora: '09:00', ...d } as any, foto && { buffer: foto }, agora);

      it('o boletim com o número e a foto: ela fica cifrada, e só a loja dela abre', async () => {
        const r = await naCentro();
        const feito = await passo(r.id, 1, { passo: 'boletim', numero: ' 1234/2027 ' }, FOTO);
        expect(feito).toEqual({ id: r.id, numero: r.numero, versao: 2 });
        // A resposta se perdeu, e ela tocou de novo: uma linha, uma foto.
        expect(await passo(r.id, 1, { passo: 'boletim', numero: '1234/2027' }, FOTO)).toEqual(feito);
        expect((await eventosDoCaso(l, r.id)).slice(1)).toEqual([
          { tipo: 'passo', por_id: l.marina.colaboradorId, por_nome: 'Marina Alves', detalhe: { passo: 'boletim', em: em('2027-05-19', '09:00').toISOString(), numero: '1234/2027' } },
        ]);
        const guardados = await l.q(`select id, tipo, mime, bytes, conteudo, criado_por_nome from dados_anexo where caso_id = $1`, [r.id]);
        expect(guardados).toMatchObject([{ tipo: 'boletim', mime: 'image/png', bytes: FOTO.length, criado_por_nome: 'Marina Alves' }]);
        expect(guardados[0].conteudo.includes(FOTO)).toBe(false);
        const visto = await daMarina(r.id);
        expect(visto.passos.find((p) => p.id === 'boletim')).toMatchObject({ feito: true, texto: 'quarta, 19/05, às 09:00, número 1234/2027', desfaz: true, botao: null });
        expect(visto.anexos.map((a) => a.tipo)).toEqual(['boletim']);
        for (const [u, unidade] of [[l.marina, l.CENTRO], [l.paulo, null]] as const) {
          const papel = await l.casosLeitura.anexo(u, unidade, r.id, guardados[0].id);
          expect([papel.nome, papel.mime, papel.bytes.equals(FOTO)]).toEqual([`boletim-caso-${r.numero}.png`, 'image/png', true]);
        }
        await expect(l.casosLeitura.anexo(l.nilo, l.NORTE, r.id, guardados[0].id)).rejects.toMatchObject(codigo('CASO_NAO_ENCONTRADO'));
        for (const id of ['x', randomUUID()]) await expect(l.casosLeitura.anexo(l.paulo, null, r.id, id)).rejects.toMatchObject(codigo('SEM_ARQUIVO'));
        // Na trilha, que a gerência lê, vai só o nome do passo.
        expect((await l.trilha(r.id)).at(-1)).toMatchObject({ acao: 'dados.caso_passo', detalhe: { numero: r.numero, passo: 'boletim' } });
      });

      it('a hora vai de quando aconteceu até agora; o número e a foto são do boletim; e o passo de outro caso não cabe', async () => {
        const r = await naCentro();
        for (const [d, code] of [
          [{ passo: 'chip', dia: '2027-05-18', hora: '21:49' }, 'HORA_INVALIDA'], [{ passo: 'chip', hora: '09:25' }, 'HORA_INVALIDA'], [{ passo: 'chip', numero: '123' }, 'NAO_CABE'], [{ passo: 'pedir_apagar' }, 'NAO_CABE'],
        ] as const) await expect(passo(r.id, 1, d)).rejects.toMatchObject(codigo(code));
        await expect(passo(r.id, 1, { passo: 'chip' }, FOTO)).rejects.toMatchObject(codigo('NAO_CABE'));
        await expect(passo(r.id, 1, { passo: 'boletim' }, Buffer.from('isto não é uma foto'))).rejects.toMatchObject(codigo('ARQUIVO_INVALIDO'));
        await expect(passo(r.id, 1, { passo: 'chip' }, undefined, l.suporte)).rejects.toMatchObject(codigo('SO_DA_LOJA'));
        expect([(await oCaso(l, r.id)).versao, (await eventosDoCaso(l, r.id)).length]).toEqual([1, 1]);
        // Às 21:50 em ponto, vale.
        await expect(passo(r.id, 1, { passo: 'chip', dia: '2027-05-18', hora: '21:50' })).resolves.toMatchObject({ versao: 2 });
        // Sem saber quando sumiu, vale o que se fez nas 24 horas antes de a loja saber.
        const semHora = await naCentro({ foiDia: undefined, foiHora: undefined });
        await expect(passo(semHora.id, 1, { passo: 'chip', dia: '2027-05-17', hora: '22:04' })).rejects.toMatchObject(codigo('HORA_INVALIDA'));
        await expect(passo(semHora.id, 1, { passo: 'chip', dia: '2027-05-17', hora: '22:05' })).resolves.toMatchObject({ versao: 2 });
        expect((await daMarina(semHora.id)).dias.desde).toBe('2027-05-17');
      });

      it('desmarcar é linha nova; o que já está feito, o que não está e a tela velha voltam com o motivo', async () => {
        const r = await naCentro();
        await passo(r.id, 1, { passo: 'chip' });
        await expect(passo(r.id, 2, { passo: 'chip' })).rejects.toMatchObject(codigo('JA_FEITO'));
        await expect(passo(r.id, 1, { passo: 'senhas' })).rejects.toMatchObject(codigo('MUDOU', { versao: 2 }));
        const desmarcar = (versao: number, qual = 'chip') => l.casos.desmarcar(l.marina, l.CENTRO, r.id, { versao, passo: qual } as any, HOJE);
        expect(await desmarcar(2)).toMatchObject({ versao: 3 });
        expect(await desmarcar(2)).toMatchObject({ versao: 3 });
        await expect(desmarcar(3)).rejects.toMatchObject(codigo('NAO_CABE'));
        await expect(desmarcar(3, 'pedir_apagar')).rejects.toMatchObject(codigo('NAO_CABE'));
        expect((await daMarina(r.id)).passos.find((p) => p.id === 'chip')).toMatchObject({ feito: false, botao: 'Já fiz' });
        expect((await eventosDoCaso(l, r.id)).map((e) => e.tipo)).toEqual(['abriu', 'passo', 'desmarcou']);
        // Marcou de novo, com outra hora: vale a última.
        await passo(r.id, 3, { passo: 'chip', hora: '09:15' });
        expect((await daMarina(r.id)).passos.find((p) => p.id === 'chip')?.texto).toBe('quarta, 19/05, às 09:15');
      });

      it('dois ao mesmo tempo: um entra, e o outro relê o caso', async () => {
        const r = await naCentro();
        const juntos = await l.juntas(LINHA_DO_CASO(r.id), () => passo(r.id, 1, { passo: 'chip' }), () => passo(r.id, 1, { passo: 'senhas' }, undefined, l.paulo));
        expect(comoFoi(juntos)).toEqual(['MUDOU', 'ok']);
        const mesmo = await l.juntas(LINHA_DO_CASO(r.id), () => passo(r.id, 2, { passo: 'boletim' }, FOTO), () => passo(r.id, 2, { passo: 'boletim' }, FOTO));
        expect(comoFoi(mesmo)).toEqual(['ok', 'ok']);
        expect([(await oCaso(l, r.id)).versao, (await l.q(`select 1 from dados_anexo where caso_id = $1`, [r.id])).length]).toEqual([3, 1]);
      });

      it('"Tinha foto de cliente nele?": quem responde é a loja, e muda quando ela muda de ideia', async () => {
        const r = await naCentro();
        const fotos = (versao: number, tem: boolean, u: AuthUser = l.marina) => l.casos.fotos(u, l.CENTRO, r.id, { versao, tem }, HOJE);
        expect(await fotos(1, true)).toMatchObject({ versao: 2 });
        expect(await fotos(1, true)).toMatchObject({ versao: 2 });
        // A mesma resposta de novo não vira outra linha.
        expect(await fotos(2, true, l.paulo)).toMatchObject({ versao: 2 });
        expect((await ver(r.id)).tinha.itens.find((x) => x.id === 'fotos')).toMatchObject({ texto: 'Tem foto de cliente, disse Marina', tom: 'crit' });
        await fotos(2, false, l.paulo);
        expect((await ver(r.id)).tinha.itens.find((x) => x.id === 'fotos')).toMatchObject({ texto: 'Nenhuma de cliente, você disse', tom: 'ok' });
        expect((await daMarina(r.id)).fotos).toEqual({ tem: false });
        const w = await abrir(semAparelho('whatsapp', { lojaId: l.CENTRO }));
        await expect(l.casos.fotos(l.marina, l.CENTRO, w.id, { versao: 1, tem: true }, HOJE)).rejects.toMatchObject(codigo('NAO_CABE'));
        expect((await daMarina(w.id)).fotos).toBeNull();
      });
    });

    describe('os passos do Regem', () => {
      const agoraMesmo = (d: Partial<NovoCasoDto> = {}, u: AuthUser = l.paulo) => abrir(haPouco({ lojaId: l.CENTRO, ...d }), u, u === l.paulo ? null : l.CENTRO, new Date());
      const corte = async (id: string) => (await l.q(`select motivo, por, desde from sessao_corte where id = $1`, [id]))[0];

      it('"Perdi o celular" corta o acesso de verdade: o presidente, o de qualquer um; o gerente, só o dele', async () => {
        const caio = await l.equipe('Caio Prado', l.CENTRO);
        const r = await agoraMesmo({ usavaId: caio }, l.marina);
        await expect(l.casos.sessoes(l.marina, l.CENTRO, r.id, { versao: 1 })).rejects.toMatchObject(codigo('COM_O_PRESIDENTE'));
        await expect(l.casos.sessoes(l.paulo, null, r.id, { versao: 7 })).rejects.toMatchObject(codigo('MUDOU', { versao: 1 }));
        expect([await corte(caio), (await oPasso(r.id, 'sessoes'))?.feito]).toEqual([undefined, false]);

        const feito = await l.casos.sessoes(l.paulo, null, r.id, { versao: 1 });
        expect(feito).toEqual({ id: r.id, numero: r.numero, versao: 2 });
        const antes = await corte(caio);
        expect(antes).toMatchObject({ motivo: 'perdi_celular', por: 'presidente' });
        // O mesmo toque de novo não corta outra vez: quem já entrou de novo com a senha continua dentro.
        expect(await l.casos.sessoes(l.paulo, null, r.id, { versao: 1 })).toEqual(feito);
        await expect(l.casos.sessoes(l.paulo, null, r.id, { versao: 2 })).rejects.toMatchObject(codigo('JA_FEITO'));
        expect(await corte(caio)).toEqual(antes);
        expect(await oPasso(r.id, 'sessoes')).toMatchObject({ feito: true, marca: 'Feito', desfaz: false, texto: expect.stringMatching(/, às \d\d:\d\d$/) });
        expect((await eventosDoCaso(l, r.id)).at(-1)).toMatchObject({ tipo: 'sessoes', por_nome: 'Paulo Reis', detalhe: { de: 'Caio Prado' } });

        const dela = await agoraMesmo({ usavaId: l.marina.colaboradorId }, l.marina);
        expect((await daMarina(dela.id, l.marina, new Date())).quemUsava).toEqual({ nome: 'Marina Alves', voce: true });
        // Quem corta o próprio acesso sai também daqui: a tela precisa saber.
        expect(await l.casos.sessoes(l.marina, l.CENTRO, dela.id, { versao: 1 })).toMatchObject({ versao: 2, voce: true });
        expect(await corte(l.marina.colaboradorId)).toMatchObject({ por: 'pessoa' });
      });

      it('o que se fez por fora, no Mister ou em Servidor local, aparece feito aqui sem ninguém tocar', async () => {
        const [caio, bia] = [await l.equipe('Caio Teles', l.CENTRO), await l.equipe('Bia Teles', l.CENTRO)];
        const [balcao, velho] = [await aparelho('Balcão novo'), await aparelho('Balcão velho', l.CENTRO, { ativo: false, revogado_em: new Date(Date.now() - 3 * 86_400_000) })];
        const r = await agoraMesmo({ usavaId: caio, equipamentoId: balcao });
        await insere(l.pool, 'sessao_corte', { id: caio, tenant_id: l.T, desde: new Date(), motivo: 'perdi_celular', por: 'pessoa' });
        await l.q(`update equipamento set ativo = false, revogado_em = now() where id = $1`, [balcao]);
        expect([(await oPasso(r.id, 'sessoes'))?.feito, (await oPasso(r.id, 'aparelho'))?.feito]).toEqual([true, true]);
        // Desligado dias antes de sumir: não há o que fazer, e a tela diz desde quando.
        const outro = await agoraMesmo({ usavaId: bia, equipamentoId: velho });
        expect(await oPasso(outro.id, 'aparelho')).toMatchObject({ feito: true, texto: expect.stringMatching(/^Já estava desligado em /) });
        await expect(l.casos.aparelho(l.paulo, null, outro.id, { versao: 1 })).rejects.toMatchObject(codigo('JA_FEITO'));
        // O corte de antes do sumiço não serve para este caso: quem estava dentro entrou depois dele.
        await insere(l.pool, 'sessao_corte', { id: bia, tenant_id: l.T, desde: new Date(Date.now() - 86_400_000), motivo: 'perdi_celular', por: 'pessoa' });
        expect((await oPasso(outro.id, 'sessoes'))?.feito).toBe(false);
        // Quem saiu da loja já não entra no Regem: nem a sessão, nem o PIN têm o que fazer.
        await l.q(`update colaborador set status = 'desligado', deleted_at = now() where id = $1`, [bia]);
        expect(await oPasso(outro.id, 'sessoes')).toMatchObject({ feito: true, texto: 'Essa pessoa já não entra no Regem' });
      });

      it('se a linha do registro não entrar, o passo aparece feito do mesmo jeito: quem diz é o banco', async () => {
        const caio = await l.equipe('Caio Luz', l.CENTRO);
        const r = await agoraMesmo({ usavaId: caio });
        const espiao = jest.spyOn((l.casos as any).vez, 'naVez').mockRejectedValueOnce(new Error('o banco caiu no meio'));
        const erros = jest.spyOn((l.casos as any).log, 'error').mockImplementation(() => undefined);
        try {
          expect(await l.casos.sessoes(l.paulo, null, r.id, { versao: 1 })).toEqual({ id: r.id, numero: r.numero, versao: 1 });
          expect(erros).toHaveBeenCalledTimes(1);
        } finally {
          espiao.mockRestore();
          erros.mockRestore();
        }
        expect([(await oPasso(r.id, 'sessoes'))?.feito, (await eventosDoCaso(l, r.id)).length]).toEqual([true, 1]);
        await expect(l.casos.sessoes(l.paulo, null, r.id, { versao: 1 })).rejects.toMatchObject(codigo('JA_FEITO'));
      });

      it('desligar o aparelho: só de quem abre "Servidor local"; e o computador do servidor pede o nome dele', async () => {
        const balcao = await aparelho('Balcão 2', l.CENTRO, { segredo_hash: 'x' });
        const r = await agoraMesmo({ equipamentoId: balcao });
        await expect(l.casos.aparelho(comPerfil(l.marina, { servidor: false }), l.CENTRO, r.id, { versao: 1 })).rejects.toMatchObject(codigo('SEM_APARELHOS'));
        expect(await l.casos.aparelho(comPerfil(l.marina), l.CENTRO, r.id, { versao: 1 })).toMatchObject({ versao: 2 });
        expect((await l.q(`select ativo, segredo_hash, revogado_em is not null as desligado from equipamento where id = $1`, [balcao]))[0]).toEqual({ ativo: false, segredo_hash: null, desligado: true });
        expect(await oPasso(r.id, 'aparelho')).toMatchObject({ feito: true });

        const servidor = await aparelho('Servidor Centro', l.CENTRO, { tipo: 'servidor_local' });
        const s = await agoraMesmo({ aparelho: 'computador', equipamentoId: servidor });
        for (const nome of [undefined, '', 'Servidor']) await expect(l.casos.aparelho(l.paulo, null, s.id, { versao: 1, nome })).rejects.toMatchObject(codigo('ESCREVA_O_NOME', { nome: 'Servidor Centro' }));
        expect((await l.q(`select ativo from equipamento where id = $1`, [servidor]))[0].ativo).toBe(true);
        await expect(l.casos.aparelho(l.paulo, null, s.id, { versao: 1, nome: ' servidor  centro ' })).resolves.toMatchObject({ versao: 2 });
        // Sem aparelho escolhido, o passo não é deste caso.
        await expect(l.casos.aparelho(l.paulo, null, (await agoraMesmo()).id, { versao: 1 })).rejects.toMatchObject(codigo('NAO_CABE'));
      });

      it('"Já troquei" o PIN só vale depois de ele mudar; e a troca de quem usava pede a conferência de novo', async () => {
        const [caio, bia] = [await l.equipe('Caio Reis', l.CENTRO), await l.equipe('Bia Reis', l.CENTRO)];
        await l.q(`update colaborador set pin_hash = 'um' where id = any($1)`, [[caio, bia]]);
        const r = await agoraMesmo({ usavaId: caio }, l.marina);
        const pins = (versao: number, id = r.id) => l.casos.pins(l.marina, l.CENTRO, id, { versao });
        await expect(pins(1)).rejects.toMatchObject(codigo('PIN_IGUAL'));
        expect([(await oCaso(l, r.id)).versao, (await oPasso(r.id, 'pins'))?.feito]).toEqual([1, false]);
        await l.q(`update colaborador set pin_hash = 'dois' where id = $1`, [caio]);
        expect(await pins(1)).toMatchObject({ versao: 2 });
        expect(await pins(1)).toMatchObject({ versao: 2 });
        await expect(pins(2)).rejects.toMatchObject(codigo('JA_FEITO'));
        expect(await oPasso(r.id, 'pins')).toMatchObject({ feito: true, texto: expect.stringMatching(/^Conferido em /) });
        // Nem o PIN, nem o resumo dele, saem do servidor.
        const { usava_pin_sha256: resumo } = await oCaso(l, r.id);
        expect(resumo).toMatch(/^[0-9a-f]{64}$/);
        expect(JSON.stringify([await ver(r.id, new Date()), await eventosDoCaso(l, r.id), await l.trilha(r.id)])).not.toContain(resumo);

        const [foi, soube] = [ha(120), ha(90)];
        const fatos = { foiDia: foi.dia, foiHora: foi.hora, soubeDia: soube.dia, soubeHora: soube.hora, descricao: null, equipamentoId: null, whatsappNele: null, dados: [], quantas: null };
        // As horas são as de quando o caso abriu: só quem usava muda.
        const { fatos: agora } = await ver(r.id, new Date());
        await l.casos.corrigir(l.paulo, null, r.id, { ...fatos, foiDia: agora.foiDia!, foiHora: agora.foiHora!, soubeDia: agora.soubeDia, soubeHora: agora.soubeHora, versao: 2, usavaId: bia }, new Date());
        expect((await oPasso(r.id, 'pins'))?.feito).toBe(false);

        // Quem nunca teve PIN não tem o passo.
        const ana = await l.equipe('Ana Reis', l.CENTRO);
        const semPin = await agoraMesmo({ usavaId: ana });
        expect(await oPasso(semPin.id, 'pins')).toBeUndefined();
        await expect(pins(1, semPin.id)).rejects.toMatchObject(codigo('NAO_CABE'));
      });

      it('o que mudou com aquele acesso, do sumiço até o Regem sair do aparelho', async () => {
        const caio = await l.equipe('Caio Brito', l.CENTRO);
        const r = await agoraMesmo({ usavaId: caio });
        const mexeu = (minutos: number, tipo: string | null) =>
          l.semTravas(async (c) => {
            await insere(c, 'audit_log', { tenant_id: l.T, actor_id: caio, tipo, acao: 'mudou', detalhe: '{}', created_at: new Date(Date.now() - minutos * 60_000) });
          });
        // Uma de antes, uma de dentro e uma que é só entrar no Regem.
        for (const [minutos, tipo] of [[200, 'cadastro'], [60, 'cadastro'], [50, null], [40, 'auth']] as const) await mexeu(minutos, tipo);
        const abriu = async () => (await ver(r.id, new Date())).perguntas.find((p) => p.id === 'abriu')?.texto;
        expect(await abriu()).toBe('O Regem ainda não saiu do aparelho');
        await l.casos.sessoes(l.paulo, null, r.id, { versao: 1 });
        expect(await abriu()).toMatch(/^Ficou aberto por (1 hora e 59 minutos|2 horas( e 1 minuto)?)\. Nesse tempo, 2 coisas mudaram com esse acesso\. O Regem anota o que se muda, não o que se olha$/);
      });
    });

    it('com a separação por empresa ligada no banco, o caso anda igual, e a outra empresa não vê nada', async () => {
      const caio = await l.equipe('Caio Neto', l.CENTRO);
      const b = l.comBarreira;
      const id = await comEmpresaNoBanco(l.T, async () => {
        const r = await b.casos.abrir(l.marina, l.CENTRO, haPouco({ usavaId: caio, whatsappNele: true }));
        const agora = ha(5);
        await b.casos.passo(l.marina, l.CENTRO, r.id, { versao: 1, passo: 'boletim', dia: agora.dia, hora: agora.hora }, { buffer: FOTO });
        await b.casos.sessoes(l.paulo, null, r.id, { versao: 2 });
        await b.casos.fotos(l.marina, l.CENTRO, r.id, { versao: 3, tem: false });
        expect(await b.casosLeitura.ver(l.paulo, null, r.id)).toMatchObject({ papel: 'presidente', versao: 4, passos: expect.arrayContaining([expect.objectContaining({ id: 'sessoes', feito: true })]) });
        expect((await b.casosLeitura.listar(l.marina, l.CENTRO)).casos).toHaveLength(1);
        expect(((await b.leitura.listar(l.paulo, null, {})) as ListaDoPresidente).casos.pede).toHaveLength(1);
        return r.id;
      });
      await comEmpresaNoBanco(l.OUTRA, async () => {
        await expect(b.casosLeitura.ver(l.paulo, null, id)).rejects.toMatchObject(codigo('CASO_NAO_ENCONTRADO'));
        expect((await b.casosLeitura.listar(l.vizinho, null)).casos).toEqual([]);
      });
    });
  });
}
