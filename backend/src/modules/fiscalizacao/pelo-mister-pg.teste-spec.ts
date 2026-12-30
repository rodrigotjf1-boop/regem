import { createHash, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { codigo, em, HOJE, insere, type LojaDoFiscal, outraFoto } from './a-loja-do-fiscal.teste-spec';
import { comAPasta } from './a-pasta.teste-spec';
import type { CasoAberto, ListaDoGerente } from './casos-leitura.service';
import { lerPerguntaDoFiscal } from './ditado-do-fiscal';
import { FiscalizacaoPeloMisterService, type NaConversa } from './fiscalizacao-pelo-mister.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A FISCALIZAÇÃO PELA CONVERSA COM O MISTER (QF4), com o banco: a resposta sai das contas da tela, cada ação grava pelo serviço dela, e o gerente não recebe nada do papel,
// do valor nem da defesa. A conversa de ponta a ponta, com os botões, é a de `mister/mister-fiscalizacao-pg.spec.ts`.

/** A porta do Mister, sobre os serviços de verdade desta loja. */
export const pelaConversa = (l: LojaDoFiscal): FiscalizacaoPeloMisterService => new FiscalizacaoPeloMisterService(l.db, l.casos, l.visitas, l.mostrar, l.pontos, l.papeis, l.pasta);
const endereco = (rota: string): string => `https://exemplo${rota}`;
/** O que nunca chega à gerência: o que o papel diz, o número, as datas do prazo, quem responde e o dinheiro. */
export const DO_PAPEL = /233\/2027|0112\/2027|5520\/2027|DET 0098|2026\/88120|R\$|4\.200|Dr\. Reis|\bRita\b|advogad|contador|19\/04|16\/04|09\/04 às|destilad|\bgin\b|auto de infra/i;

export function provaPeloMister(url: () => string): void {
  describe('pela conversa com o Mister', () => {
    const a = comAPasta(url);
    let m: FiscalizacaoPeloMisterService;
    const DIA = '2027-04-08';
    beforeAll(() => {
      m = pelaConversa(a.l);
    });
    const naHora = <R>(hora: string, fn: () => Promise<R>): Promise<R> => a.l.noDia(em(DIA, hora), fn);
    const pergunta = (u: AuthUser, en: Record<string, unknown> = {}): Promise<NaConversa> => m.consultar(u, u.unidadeId ?? null, lerPerguntaDoFiscal(en), HOJE);
    const certo = <T extends object>(r: T): Exclude<T, { erro: string }> => {
      if ('erro' in r) throw new Error(`recusou: ${String(r.erro)}`);
      return r as Exclude<T, { erro: string }>;
    };
    const claro = (x: unknown): string => JSON.stringify(x).replace(/\u00a0/g, ' ');
    const fechar = () => a.l.q(`update fiscalizacao_visita set terminou_em = clock_timestamp(), terminou_como = 'engano' where tenant_id = $1 and terminou_em is null`, [a.l.T]);

    describe('o que ele responde ao presidente', () => {
      it('os papéis, com as duas datas da tela; e um aberto, com a conta', async () => {
        const { sergio } = a.l;
        const lista: any = await a.l.casos.listar(sergio, null, {}, HOJE);
        const r = await pergunta(sergio);
        expect(r).toMatchObject({ ok: true, rota: '/vencimentos?parte=fiscalizacao' });
        expect((r.dados.papeis as any[]).map((p) => [p.orgao, p.loja, p.ultimoDia, p.diaSeguro])).toEqual(lista.itens.slice(0, 8).map((i: any) => [i.orgao, i.loja, i.ultimo, i.seguro ?? undefined]));
        expect(r.dados.oQuePedeVoce).toHaveLength(Math.min(8, lista.pede.length));

        const um = await pergunta(sergio, { orgaoDoFiscal: 'procon' });
        const c: CasoAberto = await a.l.casos.abrir(sergio, null, a.ids.procon, HOJE);
        expect(um.rota).toBe(`/vencimentos?parte=fiscalizacao&abrir=${a.ids.procon}`);
        expect(um.dados.prazo).toEqual(c.prazo.map((d) => `${d.rotulo}: ${d.valor}${d.nota ? ` (${d.nota})` : ''}`));
        expect(claro(um.dados.situacao)).toContain(c.topo.titulo);
        // Dois do mesmo órgão: ele pergunta qual, com os nomes. "O da Norte" já basta.
        expect(await pergunta(sergio, { orgaoDoFiscal: 'vigilancia' })).toEqual({ ok: false, dados: { erro: expect.stringMatching(/^Há mais de um papel assim: .*Loja Norte.*Loja Centro|Loja Centro.*Loja Norte/) }, rota: null });
        expect((await pergunta(sergio, { orgaoDoFiscal: 'vigilancia', qualPapelDoFiscal: 'o da Loja Norte' })).rota).toContain(a.ids.vigi);
        expect((await pergunta(sergio, { qualPapelDoFiscal: 'o da receita federal' })).dados.erro).toMatch(/^Não achei esse papel\./);
      });

      it('antes de pagar: o que a tela mostra, dos dois lados, e nenhum conselho', async () => {
        const c = await a.l.casos.abrir(a.l.sergio, null, a.ids.vigi, HOJE);
        const r = await pergunta(a.l.sergio, { assuntoDoFiscal: 'pagar', qualPapelDoFiscal: 'vigilância da Norte' });
        expect(r.ok).toBe(true);
        if (c.antesDePagar) expect(r.dados.antesDePagar).toHaveLength(c.antesDePagar.itens.length);
        expect(r.dados.comoFalar).toMatch(/^Não diga para pagar, nem para não pagar\./);
      });

      it('a pasta: o mesmo que a tela, com o que falta fora do que vai ao fiscal; e o do bombeiro diz quem entrega', async () => {
        const t = await a.ver('procon');
        const r: any = await pergunta(a.l.sergio, { assuntoDoFiscal: 'pasta', orgaoDoFiscal: 'procon' });
        expect(r.rota).toBe(`/vencimentos?parte=fiscalizacao&pasta=${a.ids.procon}`);
        expect(r.dados).toMatchObject({ vaiPara: 'Dr. Reis', jaMandou: false, dias: 'janeiro a março' });
        expect([r.dados.oQueVai.length, r.dados.soParaVoceEQuemResponde.length, r.dados.ficaDeFora.length]).toEqual([t.vai.length, t.so.length, t.fora.length]);
        expect(r.dados.soParaVoceEQuemResponde.join('\n')).toMatch(/A nota de 2 garrafas de gin.*\(Falta\)/);
        expect(r.dados.oQueVai.join('\n')).not.toMatch(/falta|sem nota/i);
        const b: any = await pergunta(a.l.sergio, { assuntoDoFiscal: 'pasta', orgaoDoFiscal: 'bombeiros' });
        expect(b.dados).toMatchObject({ quemEntrega: expect.stringContaining('assina e entrega') });
        // Olhar pela conversa também não grava nada.
        expect([await a.linha('procon'), await a.passos('procon')]).toEqual([undefined, []]);
      });
    });

    describe('o que o gerente não recebe (QF-11)', () => {
      it('do papel, do valor e da defesa, a frase do desenho e a parte dele, pergunte como perguntar', async () => {
        for (const u of [a.l.marina, a.l.paulo])
          for (const assuntoDoFiscal of ['papeis', 'pagar', 'pasta', 'minha_parte'])
            for (const orgaoDoFiscal of ['', 'vigilancia', 'procon', 'trabalho']) {
              const r = await pergunta(u, { assuntoDoFiscal, orgaoDoFiscal, qualPapelDoFiscal: 'o da multa de dezembro' });
              expect([r.ok, r.rota]).toEqual([true, '/vencimentos?parte=fiscalizacao']);
              if (assuntoDoFiscal !== 'minha_parte') expect(r.dados.respondaAssim).toBe('Esse papel fica com o presidente.');
              expect([u.nome, assuntoDoFiscal, DO_PAPEL.exec(claro(r.dados).replace('de 2 garrafas de gin', '').replace('das 2 garrafas de gin', ''))?.[0]]).toEqual([u.nome, assuntoDoFiscal, undefined]);
              for (const id of Object.values(a.ids)) expect(claro(r)).not.toContain(id);
            }
        // A parte dela é a da tela, com as mesmas palavras.
        const daTela = ((await a.l.casos.listar(a.l.marina, a.l.CENTRO, {}, HOJE)) as ListaDoGerente).pontos;
        const daqui: any = (await pergunta(a.l.marina, { assuntoDoFiscal: 'minha_parte' })).dados.oQueArrumar;
        expect(daqui.map((t: string) => t.split(': ')[0])).toEqual(daTela.map((p) => p.texto));
      });

      it('as duas ações do papel são só do presidente, e a recusa não diz nada dele', async () => {
        const d = { orgao: 'procon', pediu: 'achar a nota', compra: 'as duas de gin' };
        for (const r of [await m.prepararPassar(a.l.marina, a.l.CENTRO, d, ['achar a nota'], HOJE), await m.prepararPergunta(a.l.marina, a.l.CENTRO, d, HOJE)])
          expect(r).toEqual({ erro: 'Esse papel fica com o presidente.', doPresidente: true });
        await expect(m.passar(a.l.marina, a.l.CENTRO, { caso: a.ids.procon, pediu: ['x'], ate: DIA }, randomUUID(), endereco, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
        await expect(m.perguntar(a.l.marina, a.l.CENTRO, { caso: a.ids.procon, quem: 'Dr. Reis', compras: ['x'] }, endereco, HOJE)).rejects.toMatchObject(codigo('SO_PRESIDENTE'));
      });

      it('o suporte e a outra empresa não recebem nada, e com a peça desligada ele diz que não dá', async () => {
        expect((await pergunta(a.l.suporte)).ok).toBe(false);
        const deFora = await pergunta(a.l.vizinha);
        expect(deFora).toMatchObject({ ok: true, dados: { resumo: 'Nenhum papel de fiscal guardado.' } });
        for (const id of Object.values(a.ids)) expect(claro(deFora)).not.toContain(id);
        await a.l.desligada(async () => expect((await pergunta(a.l.sergio)).ok).toBe(false));
      });
    });

    describe('a visita', () => {
      afterEach(fechar);
      const vigilancia = { orgao: 'vigilancia', nomeDoFiscal: 'Ana Prado', matricula: 'VS-118' };
      const FALAS = ['A fiscal da vigilância está aqui, é a Ana Prado, matrícula VS 118'];

      it('preparar não grava; o toque abre, põe o nome e avisa; o segundo toque é a mesma visita', async () => {
        const { paulo, NORTE } = a.l;
        const antes = await a.l.q(`select count(*)::int as n from fiscalizacao_visita where tenant_id = $1`, [a.l.T]);
        const p = certo(await m.prepararAbrir(paulo, NORTE, vigilancia, FALAS, HOJE));
        expect(p).toMatchObject({ lojaId: NORTE, titulo: 'Abrir a visita do fiscal', ditado: { orgao: 'vigilancia', nome: 'Ana Prado', matricula: 'VS-118' } });
        expect(p.linhas).toEqual(['Quem veio: o fiscal da Vigilância', 'Loja: Loja Norte', 'Nome: Ana Prado, matrícula VS-118', 'O presidente recebe o aviso.']);
        expect(semSorteio(p.paraAIa)).not.toMatch(/Ana|118/);
        expect(await a.l.q(`select count(*)::int as n from fiscalizacao_visita where tenant_id = $1`, [a.l.T])).toEqual(antes);

        const chave = randomUUID();
        const abrir = () => naHora('10:05', () => m.abrir(paulo, p.lojaId, p.ditado, chave, endereco));
        const dito = await abrir();
        const [v] = (await a.l.visitas.ver(paulo, NORTE, em(DIA, '10:06'))).visitas;
        expect(v).toMatchObject({ orgao: 'vigilancia', fiscal: { nome: 'Ana Prado', matricula: 'VS-118' } });
        // Sem o Mister ligado a um presidente, ninguém ouve que ele foi avisado.
        expect(dito).toMatch(/^O aviso ao presidente não saiu\. Ligue para ele agora/);
        expect(dito).toContain('Acompanhe a visita, a mesma pessoa do começo ao fim.');
        expect(dito).toContain(`Os papéis e o que não fazer: https://exemplo/vencimentos?parte=fiscalizacao&visita=${v.id}`);
        expect(await abrir()).toMatch(/^Esta visita já estava aberta\./);
        expect((await a.l.visitas.ver(paulo, NORTE, em(DIA, '10:06'))).visitas).toHaveLength(1);
        // Do mesmo órgão, outra proposta não abre outra: o que contarem entra nesta.
        expect(await m.prepararAbrir(paulo, NORTE, { orgao: 'vigilancia' }, [], HOJE)).toEqual({ erro: expect.stringMatching(/visita_do_fiscal_anotar\.$/) });
        // O nome dele não vai à trilha nem à história.
        expect(semSorteio([await a.l.trilha(v.id), await a.l.eventosDaVisita(v.id)])).not.toMatch(/Ana Prado|118/);
      });

      it('com o WhatsApp do presidente ligado, a resposta diz que ele está sendo avisado; ao próprio presidente, só que abriu', async () => {
        await a.l.comMister(async () => {
          // A visita leva a hora do banco: a conta dos três minutos é contra ela.
          const [{ agora }] = await a.l.q(`select clock_timestamp() as agora`);
          const aviso = await m.abrir(a.l.marina, a.l.CENTRO, { orgao: 'procon', nome: null, matricula: null }, randomUUID(), endereco, new Date(agora));
          expect(aviso).toMatch(/^Estou avisando o presidente\. Peça o nome e a matrícula, e acompanhe a visita/);
        });
        expect(await naHora('10:07', () => m.abrir(a.l.sergio, a.l.NORTE, { orgao: 'procon', nome: null, matricula: null }, randomUUID(), endereco))).toMatch(/^Abri a visita\. Peça o nome/);
      });

      it('o presidente com duas lojas diz qual; sem o órgão, ele pergunta de onde é', async () => {
        expect(await m.prepararAbrir(a.l.sergio, null, { orgao: 'procon' }, [], HOJE)).toEqual({ erro: expect.stringMatching(/^Falta saber de qual loja/) });
        expect(await m.prepararAbrir(a.l.marina, a.l.CENTRO, {}, ['tem um fiscal aqui'], HOJE)).toEqual({ erro: expect.stringMatching(/^Falta saber de onde é o fiscal/) });
      });

      it('"o que fazer" traz a visita aberta, os papéis daquele fiscal e o que não fazer', async () => {
        await naHora('10:05', () => a.l.visitas.comecar(a.l.paulo, a.l.NORTE, { chave: randomUUID(), orgao: 'vigilancia' }));
        const r: any = await pergunta(a.l.paulo, { assuntoDoFiscal: 'agora' });
        const daTela = await a.l.mostrar.listar(a.l.paulo, a.l.NORTE, { orgao: 'vigilancia', lojaId: a.l.NORTE }, HOJE);
        expect(r.dados.papeisParaMostrar).toHaveLength(Math.min(10, daTela.papeis.length));
        expect(r.dados).toMatchObject({ quemVeio: 'O fiscal da Vigilância', visitasAbertas: [{ loja: 'Loja Norte', falta: 'o nome e a matrícula dele' }], naoFaca: expect.arrayContaining(['Completar planilha ou papel na hora.']) });
        expect(r.rota).toMatch(/&visita=[0-9a-f-]{36}$/);
        // A gerente da outra loja recebe o que fazer, e não a visita.
        expect((await pergunta(a.l.marina, { assuntoDoFiscal: 'agora' })).dados.visitasAbertas).toEqual([]);
        // Se a leitura das visitas cai, o que fazer responde do mesmo jeito.
        const cai = pelaConversa({ ...a.l, visitas: { ver: async () => Promise.reject(new Error('caiu')) } as any });
        (cai as any).log.error = () => undefined;
        expect((await cai.consultar(a.l.paulo, a.l.NORTE, lerPerguntaDoFiscal({ assuntoDoFiscal: 'agora' }), HOJE)).dados).toMatchObject({ assimQueEleChega: expect.any(Array), naoLi: expect.stringContaining('abrir a tela') });
      });

      it('anotar: o nome, a pergunta e "foi embora" num toque só; e o que alguém mudou na tela no meio não é passado por cima', async () => {
        const { marina, CENTRO } = a.l;
        const { id } = await naHora('10:05', () => a.l.visitas.comecar(marina, CENTRO, { chave: randomUUID(), orgao: 'balanca' }));
        const falas = ['é o Caio Dantas. perguntou quem afere a balança. já foi embora'];
        const dito = { nomeDoFiscal: 'Caio Dantas', perguntou: 'quem afere a balança', foiEmbora: 'sim' };
        const p = certo(await m.prepararAnotar(marina, CENTRO, dito, falas, HOJE));
        expect(p.linhas).toEqual(['O fiscal da balança, Loja Centro', 'O fiscal: Caio Dantas', 'Ele perguntou: quem afere a balança', 'Ele foi embora agora']);
        expect(p.paraAIa).toEqual(['O fiscal da balança, Loja Centro', 'quem é o fiscal', 'uma pergunta dele', 'Ele foi embora agora']);
        const chave = randomUUID();
        const r = await naHora('10:15', () => m.anotar(marina, CENTRO, p.ditado, chave, endereco));
        expect(r).toMatch(/^Anotei com a hora\.\n\nDiga a ele que vai confirmar\.\n\nEle deixou papel\? Mande a foto de cada página aqui\./);
        const [v] = (await a.l.visitas.ver(marina, CENTRO, em(DIA, '10:20'))).visitas;
        expect(v).toMatchObject({ id, saiu: '10:15', fiscal: { nome: 'Caio Dantas' }, perguntas: [{ texto: 'quem afere a balança' }] });
        // O mesmo toque de novo não repete a pergunta.
        await naHora('10:16', () => m.anotar(marina, CENTRO, p.ditado, chave, endereco));
        expect((await a.l.visitas.ver(marina, CENTRO, em(DIA, '10:20'))).visitas[0].perguntas).toHaveLength(1);
        expect(await m.prepararAnotar(marina, CENTRO, dito, falas, HOJE)).toEqual({ erro: expect.stringMatching(/^Isso já está anotado/) });

        // Entre a pergunta e o toque, outra pessoa corrigiu o nome na tela.
        const outro = certo(await m.prepararAnotar(marina, CENTRO, { matricula: '77-B' }, ['a matrícula é 77-B'], HOJE));
        await a.l.visitas.fiscal(a.l.sergio, null, id, { versao: v.versao, matricula: '78' });
        await expect(m.anotar(marina, CENTRO, outro.ditado, randomUUID(), endereco, HOJE)).rejects.toMatchObject(codigo('MUDOU'));
        await fechar();
        await expect(m.anotar(marina, CENTRO, outro.ditado, randomUUID(), endereco, HOJE)).rejects.toMatchObject(codigo('VISITA_ACABOU'));
        expect(await m.prepararAnotar(marina, CENTRO, { foiEmbora: 'sim' }, [], HOJE)).toEqual({ erro: expect.stringMatching(/^Não há visita de fiscal aberta/) });
      });

      it('"só olhou e foi embora": sem visita aberta, o mesmo toque abre e termina; o que ele pediu vira tarefa, e a repetição não', async () => {
        const { marina, CENTRO } = a.l;
        const falas = ['veio um fiscal da prefeitura, só olhou e foi embora', 'pediu para tirar a mesa da calçada'];
        const p = certo(await m.prepararOrientou(marina, CENTRO, { orgao: 'prefeitura', pediu: 'tirar a mesa da calçada' }, falas, HOJE));
        expect(p.linhas).toEqual(['Quem veio: o fiscal da prefeitura', 'Loja: Loja Centro', 'O que ele pediu, que vira tarefa da loja: tirar a mesa da calçada', 'Até sábado, 08/05']);
        const chave = randomUUID();
        const tocar = () => naHora('11:30', () => m.orientou(marina, CENTRO, p.ditado, chave, endereco));
        expect(await tocar()).toMatch(/^Anotei o dia e a hora\. Visita que só orienta também conta: a próxima já pode multar\.\n\nVirou tarefa da loja, até sábado, 08\/05\./);
        await tocar();
        const casos = await a.l.q(`select c.id, c.sem_papel, (select count(*)::int from fiscalizacao_ponto p where p.caso_id = c.id) as pontos from fiscalizacao_caso c where c.tenant_id = $1 and c.orgao = 'prefeitura'`, [a.l.T]);
        expect(casos).toEqual([{ id: expect.any(String), sem_papel: true, pontos: 1 }]);
        // Com a visita aberta, o órgão é o dela, e nada pedido também se anota.
        await naHora('12:00', () => a.l.visitas.comecar(marina, CENTRO, { chave: randomUUID(), orgao: 'bombeiros' }));
        const q = certo(await m.prepararOrientou(marina, CENTRO, {}, [], HOJE));
        expect(q.linhas).toEqual(['Quem veio: o bombeiro', 'Loja: Loja Centro', 'Ele não pediu nada para arrumar']);
        expect(await naHora('12:10', () => m.orientou(marina, CENTRO, q.ditado, randomUUID(), endereco))).toContain('é ele quem põe na lista agora');
        // Sem visita e sem o órgão, ele pergunta de onde era.
        expect(await m.prepararOrientou(marina, CENTRO, {}, [], HOJE)).toEqual({ erro: expect.stringMatching(/^Falta saber de onde é o fiscal/) });
      });

      it('com duas visitas abertas, ele pergunta de qual se fala', async () => {
        for (const orgao of ['procon', 'vigilancia'] as const) await naHora('10:05', () => a.l.visitas.comecar(a.l.marina, a.l.CENTRO, { chave: randomUUID(), orgao }));
        expect(await m.prepararAnotar(a.l.marina, a.l.CENTRO, { foiEmbora: 'sim' }, [], HOJE)).toEqual({ erro: expect.stringMatching(/^Há mais de uma visita aberta: .*Procon.*Vigilância|Vigilância.*Procon/) });
        expect(certo(await m.prepararAnotar(a.l.marina, a.l.CENTRO, { orgao: 'procon', foiEmbora: 'sim' }, [], HOJE)).linhas[0]).toMatch(/Procon/);
      });
    });

    describe('o papel que ele deixou, mandado pela conversa', () => {
      afterEach(fechar);
      /** Pela porta do leitor, como a foto que chega pelo WhatsApp. */
      const mandado = async (tipo: string | null = 'auto_infracao'): Promise<{ id: string; hash: string }> => {
        const bytes = Buffer.from(`%PDF-1.4 ${randomUUID()}`);
        const hash = createHash('sha256').update(bytes).digest('hex');
        const { id } = await a.l.caixa.guardarNaCaixa(a.l.marina as any, a.l.CENTRO, { bytes, mime: 'application/pdf', nome: 'papel.pdf', hash } as any, tipo, 'whatsapp');
        return { id, hash };
      };
      const abrir = (orgao: 'procon' | 'vigilancia') => naHora('10:05', () => a.l.visitas.comecar(a.l.marina, a.l.CENTRO, { chave: randomUUID(), orgao }));
      const daCaixa = (id: string) => a.l.q(`select orgao, recebido_dia::text as dia, recebido_hora::text as hora, visita_id from fiscalizacao_caso where mandado_id = $1`, [id]);

      it('a visita aberta acaba, e o papel fica com o dia, a hora e o órgão dela; quem mandou só ouve o que é da loja', async () => {
        const visita = await abrir('vigilancia');
        const p = await naHora('10:40', () => mandado());
        const dito = await naHora('10:41', () => m.oPapelDaVisita(a.l.marina, a.l.CENTRO, p.hash));
        expect(dito).toMatch(/^Se você assinou, isso mostra que você recebeu, e o prazo já está correndo\./);
        expect(dito).not.toMatch(DO_PAPEL);
        expect(await daCaixa(p.id)).toEqual([{ orgao: 'vigilancia', dia: DIA, hora: expect.stringMatching(/^10:4\d/), visita_id: visita.id }]);
        expect(await a.l.visita(visita.id)).toMatchObject({ terminou_como: 'papel' });
        // A mesma foto de novo não muda nada, e a frase é a mesma.
        expect(await m.oPapelDaVisita(a.l.marina, a.l.CENTRO, p.hash, em(DIA, '10:50'))).toBe(dito);
      });

      it('com duas visitas, ou sem nenhuma, ninguém adivinha: o presidente diz na tela', async () => {
        const visitas = [await abrir('procon'), await abrir('vigilancia')];
        const p = await mandado();
        expect(await m.oPapelDaVisita(a.l.marina, a.l.CENTRO, p.hash, HOJE)).not.toBeNull();
        expect(await daCaixa(p.id)).toEqual([]);
        for (const v of visitas) expect(await a.l.visita(v.id)).toMatchObject({ terminou_em: null });
        // Uma conta de luz não é papel de fiscal: a visita continua.
        await fechar();
        const outra = await abrir('procon');
        const conta = await mandado('conta_luz');
        expect(await m.oPapelDaVisita(a.l.marina, a.l.CENTRO, conta.hash, HOJE)).toBeNull();
        expect(await a.l.visita(outra.id)).toMatchObject({ terminou_em: null });
        // O papel de uma loja não é o de outra.
        expect(await m.oPapelDaVisita(a.l.paulo, a.l.NORTE, p.hash, HOJE)).toBeNull();
      });
    });

    describe('o que a loja arruma', () => {
      const vigi = { orgao: 'vigilancia', papel: 'o da Loja Norte' };

      it('o presidente passa à loja, com a tarefa que não fala do papel; o mesmo toque não repete', async () => {
        const falas = ['passa para a Norte: pintar a parede do estoque; trocar o ralo'];
        const p = certo(await m.prepararPassar(a.l.sergio, null, { ...vigi, pediu: 'pintar a parede do estoque\ntrocar o ralo', ate: '2027-04-12' }, falas, HOJE));
        expect(p.linhas).toEqual(['Loja: Loja Norte', '• pintar a parede do estoque', '• trocar o ralo', 'Até segunda, 12/04', 'A tarefa não fala do papel, do valor nem da defesa.']);
        const chave = randomUUID();
        const tocar = () => m.passar(a.l.sergio, p.lojaId, p.ditado, chave, endereco, HOJE);
        expect(await tocar()).toMatch(/^Passei à loja: 2 tarefas, até segunda, 12\/04\./);
        expect(await tocar()).toMatch(/^Isto já estava na lista da loja\./);
        const novos = (await a.l.pontosDe(a.ids.vigi)).filter((x) => /parede|ralo/.test(x.texto));
        expect(novos).toHaveLength(2);
        expect(semSorteio(await a.l.tarefaDe(novos[0].id))).not.toMatch(/0112|fiscal|auto|multa|prazo|defesa|vigil/i);
        // O que ninguém disse não vira tarefa, nem o que alguém acha do fiscal.
        expect(await m.prepararPassar(a.l.sergio, null, { ...vigi, pediu: 'lavar a caixa de gordura' }, falas, HOJE)).toEqual({ erro: expect.stringMatching(/^O que ele pediu para arrumar tem de ser o que a pessoa contou/) });
        expect(await m.prepararPassar(a.l.sergio, null, { ...vigi, pediu: 'dar uma propina' }, ['dar uma propina'], HOJE)).toEqual({ erro: expect.stringMatching(/^Isto não entra/) });
      });

      it('o papel que ainda espera na caixa pede para conferir antes', async () => {
        const id = await naHora('09:30', () => a.l.mandar(a.l.marina, { recebidoDia: DIA, orgao: 'prefeitura' }));
        const dito = { orgao: 'prefeitura', papel: 'prefeitura da Loja Centro', pediu: 'tirar o toldo' };
        const r = await m.prepararPassar(a.l.sergio, null, dito, ['tirar o toldo'], HOJE);
        expect(r).toEqual({ erro: expect.stringMatching(/^(O presidente ainda não conferiu este papel|Há mais de um papel assim)/) });
        await a.l.q(`update vencimento_mandado set situacao = 'descartado', arquivo = null, resolvido_em = clock_timestamp() where id = $1`, [id]);
      });

      it('dar como feito, com a foto da conversa: pelo gerente, que não conhece o papel, e pelo presidente', async () => {
        const p = certo(await m.prepararFeito(a.l.paulo, a.l.NORTE, { oQueFicouPronto: 'o procedimento da temperatura', foto: '2' }, HOJE));
        expect(p).toMatchObject({ lojaId: a.l.NORTE, ditado: { caso: null, dia: DIA, foto: 2 }, linhas: ['Assinar o procedimento da temperatura', 'Com a foto 2 desta conversa'] });
        for (const id of Object.values(a.ids)) expect(claro(p)).not.toContain(id);
        const dito = await naHora('14:57', () => m.darComoFeito(a.l.paulo, p.lojaId, p.ditado, outraFoto().buffer, endereco));
        expect(dito).toMatch(/^Anotei com a hora\. Arrumar logo, por conta própria, conta a favor da loja\./);
        const [ponto] = (await a.l.pontosDe(a.ids.vigi)).filter((x) => x.id === p.ditado.ponto);
        expect(ponto).toMatchObject({ feito_dia: DIA, feito_por: a.l.paulo.colaboradorId });
        expect((await a.l.tarefaDe(ponto.id)).estado).toBe('feita');
        expect(await a.l.fotosDe('ponto_id', ponto.id)).toHaveLength(1);

        // O presidente, entre todos os papéis; sem foto, a resposta pede uma.
        const q = certo(await m.prepararFeito(a.l.sergio, null, { oQueFicouPronto: 'Nilo conferiu o ponto' }, HOJE));
        expect(q.ditado).toMatchObject({ caso: a.ids.trab, foto: null });
        expect(await m.darComoFeito(a.l.sergio, q.lojaId, q.ditado, null, endereco, HOJE)).toContain('Se der, mande uma foto de como ficou.');
        // O que não está na lista não se inventa: ele diz o que falta e pergunta.
        expect(await m.prepararFeito(a.l.marina, a.l.CENTRO, { oQueFicouPronto: 'a coifa' }, HOJE)).toEqual({ erro: expect.stringMatching(/^(Não achei isso na lista\. O que falta: |Não há nada na lista)/) });
      });

      it('com a foto obrigatória na empresa, sem foto ele pede; e a foto da conversa só serve quando há o que arrumar', async () => {
        const falta = await m.aFotoServe(a.l.marina, a.l.CENTRO, HOJE);
        expect(falta.every((p) => !p.feito || p.semFoto)).toBe(true);
        expect(falta.map((p) => p.texto)).toContain('Achar a nota das 2 garrafas de gin');
        expect([await m.aFotoServe(a.l.suporte, null, HOJE), await a.l.desligada(() => m.aFotoServe(a.l.marina, a.l.CENTRO, HOJE))]).toEqual([[], []]);
        await insere(a.l.pool, 'entitlement', { tenant_id: a.l.T, modulo: 'tarefa_foto_conclusao', ativo: true });
        const semFoto = await m.prepararFeito(a.l.marina, a.l.CENTRO, { oQueFicouPronto: 'a nota do gin' }, HOJE);
        expect((await pergunta(a.l.marina, { assuntoDoFiscal: 'minha_parte' })).dados.fotoObrigatoria).toBe('A empresa pede foto para dar como feito.');
        await a.l.q(`delete from entitlement where tenant_id = $1 and modulo = 'tarefa_foto_conclusao'`, [a.l.T]);
        expect(semFoto).toEqual({ erro: expect.stringMatching(/^A empresa pede foto/) });
      });
    });

    it('"tira essas duas da lista": nada sai da conta, e a pergunta entra no texto da pasta', async () => {
      const antes = await a.ver('procon');
      const p = certo(await m.prepararPergunta(a.l.sergio, null, { orgao: 'procon', compra: 'as duas de gin' }, HOJE));
      expect(p).toMatchObject({ titulo: 'Escrever a pergunta para Dr. Reis', ditado: { caso: a.ids.procon, quem: 'Dr. Reis' } });
      expect(p.linhas.at(-1)).toBe('A pergunta é como contar essa compra sem nota na resposta. Ela continua na conta, à vista.');
      expect(await a.linha('procon')).toBeUndefined();
      const tocar = () => m.perguntar(a.l.sergio, p.lojaId, p.ditado, endereco, HOJE);
      expect(await tocar()).toMatch(/^Escrevi a pergunta para Dr\. Reis: como contar essa compra sem nota na resposta\. Ela vai no texto da pasta, e nada saiu da conta\./);
      const depois = await a.ver('procon');
      expect([depois.so.map((i) => i.nome), depois.vai.map((i) => i.nome), depois.tirados]).toEqual([antes.so.map((i) => i.nome), antes.vai.map((i) => i.nome), []]);
      expect(depois.texto.texto).not.toBe(antes.texto.texto);
      expect(depois.texto.texto).toMatch(/2 garrafas de gin/);
      // De novo, a mesma pergunta: o texto não muda.
      await tocar();
      expect((await a.ver('procon')).texto.texto).toBe(depois.texto.texto);
      // Nada foi mandado a ninguém.
      expect(await a.oQueSaiu('procon')).toEqual({ envios: 0, links: 0, arquivos: 0 });
      // No papel que a própria loja responde, não há a quem perguntar.
      expect(await m.prepararPergunta(a.l.sergio, null, { orgao: 'bombeiros', compra: 'todas' }, HOJE)).toEqual({ erro: expect.stringMatching(/^(Este papel é a própria loja que responde|Não há compra sem nota)/) });
    });
  });
}
