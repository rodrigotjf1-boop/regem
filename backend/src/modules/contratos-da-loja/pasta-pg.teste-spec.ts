import { createHash, randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import type { AuthUser } from '../../auth/auth-user';
import { paginasDoPdf } from '../../common/abrir-pdf.teste-spec';
import { abrirZipEmBytes } from '../../common/abrir-zip.teste-spec';
import { cifrar } from '../../common/cifra-segredo';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { umPapel } from '../fiscalizacao/a-loja-do-fiscal.teste-spec';
import type { CorreioDeMentira } from '../pacote-contador/pacote-correio.teste-spec';
import { comOPacoteLigado } from '../saude-trabalho/acidente-pg.teste-spec';
import { abrirOsContratos, ALUGUEL, codigo, insere, type LojaDosContratos, montarContratos } from './a-loja-dos-contratos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PASTA DO ADVOGADO PELAS ROTAS, com o banco e o caminho do pacote de verdade; o e-mail e o WhatsApp são de mentira, e nada sai para fora. O que não
// pode falhar: ela leva só o que é do contrato e o que a pessoa marcou, vai uma vez só, com "enviar", o número e o PIN, e sem o envio ligado se baixa.

const PIN = '604817';
const DO_ADVOGADO = { email: 'reis@advocacia.exemplo', whatsapp: '5511960000001' };
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const semNbsp = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\u00a0/g, ' ')) as T;
const textoDo = (b: Buffer): string => paginasDoPdf(b).join(' ').replace(/\s+/g, ' ');

export function provaDaPasta(url: () => string): void {
  describe('a pasta do advogado', () => {
    let l: LojaDosContratos;
    beforeAll(async () => {
      l = await abrirOsContratos(url());
    });
    comOPacoteLigado({ ligar: () => l.correio.ligar(), desligar: () => l?.correio.desligar(), limpar: () => l?.correio.limpar() } as unknown as CorreioDeMentira);
    beforeAll(async () => {
      await l.q(`update advogado set email = $2, whatsapp = $3 where tenant_id = $1`, [l.T, DO_ADVOGADO.email, DO_ADVOGADO.whatsapp]);
      await insere(l.pool, 'cardapio_config', { tenant_id: l.T, token: `contratos-${randomUUID()}`, provedor: 'evolution', evolution_instancia: `loja-${l.T}` });
      const hash = await bcrypt.hash(PIN, 4);
      for (const u of [l.sergio, l.sonia, l.paulo]) await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: u.colaboradorId, pin_hash: hash, frase: cifrar('pão na chapa') });
    });
    afterEach(async () => {
      l.fotos.falta = null;
      for (const t of ['pacote_avulso', 'conta_pagar', 'lancamento_caixa', 'titulo_financeiro', 'contrato_loja_pin']) await l.q(`delete from ${t} where tenant_id = $1`, [l.T]);
      await l.limpar();
    });
    afterAll(() => l?.fechar());

    /** Uma conta paga em Contas a pagar. `foto`: com o comprovante. */
    const pagou = async (dia: string, o: { nome?: string; de?: string; centavos?: number; foto?: string } = {}) => {
      const reais = ((o.centavos ?? 1_100_000) / 100).toFixed(2);
      const f = await insere(l.pool, 'fornecedor', { tenant_id: l.T, nome: o.de ?? 'Imobiliária Vila Nova' });
      const t = await insere(l.pool, 'titulo_financeiro', { tenant_id: l.T, unidade_id: l.NORTE, tipo: 'pagar', descricao: o.nome ?? 'Aluguel do mês', valor: reais, vencimento: dia, status: 'pago', categoria: 'Aluguel', fornecedor_id: f.id });
      const b = await insere(l.pool, 'lancamento_caixa', { tenant_id: l.T, unidade_id: l.NORTE, titulo_id: t.id, tipo: 'saida', valor: reais, data: dia, forma: 'pix' });
      if (!o.foto) return;
      const k = await insere(l.pool, 'conta_pagar', { tenant_id: l.T, unidade_id: l.NORTE, situacao: 'lancada', origem: 'digitada', quem: 'Imobiliária', descricao: 'Aluguel', titulo_id: t.id });
      await insere(l.pool, 'conta_pagar_baixa', { tenant_id: l.T, conta_id: k.id, titulo_id: t.id, situacao: 'feita', prova: 'cupom', lancamento_id: b.id, valor_centavos: o.centavos ?? 1_100_000, pago_em: dia, comprovante_ref: o.foto });
    };
    /** O aluguel vencido da Loja Norte, com o papel dele e dois pagamentos, um com a foto. */
    const oVencido = async (): Promise<string> => {
      const { id } = await l.aluguel();
      const papel: any = await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.NORTE, tipo: 'aluguel', nome: 'Contrato de aluguel', venceEm: '2026-10-31' } as any, umPapel(`O contrato de aluguel ${randomUUID()}`) as any);
      await l.rota('papel', l.sergio, { id, body: { papelId: papel.id } });
      await pagou('2026-12-05');
      await pagou('2027-01-05', { foto: 'comprovante-de-janeiro' });
      return id;
    };
    const ver = (id: string, quem: AuthUser = l.sergio): Promise<any> => l.rota('verPasta', quem, { id });
    const corpo = async (id: string, itens: string[], mais: Record<string, unknown> = {}) => {
      const t = await ver(id);
      return { itens, para: t.para.id, visto: t.visto, escrito: `enviar ${itens.length}`, pin: PIN, chave: randomUUID(), ...mais };
    };
    const mandar = (id: string, body: any, quem: AuthUser = l.sergio): Promise<any> => l.rota('mandarPasta', quem, { id, body }).then(semNbsp);
    const baixar = async (id: string, itens: string[]): Promise<Record<string, Buffer>> => abrirZipEmBytes((await l.pastaDoContrato.baixar(l.sergio, null, id, { itens })).bytes);
    const oQueSaiu = async () =>
      (await l.q(
        `select (select count(*)::int from contrato_loja_pasta where tenant_id = $1) as pastas, (select count(*)::int from pacote_avulso where tenant_id = $1) as links`, [l.T],
      ))[0];
    const NADA = { pastas: 0, links: 0 };
    const errosDoPin = async (): Promise<number> => (await l.q(`select coalesce(sum(erros), 0)::int as n from contrato_loja_pin where tenant_id = $1`, [l.T]))[0].n;

    it('mostra o que pode ir, o que vai escrito e quem recebe, e nada sai', async () => {
      const id = await oVencido();
      const t = semNbsp(await ver(id));
      expect(t).toMatchObject({ contratoId: id, nome: 'Aluguel da Loja Norte', para: { nome: 'Dr. Reis' }, naoManda: null, pastas: [] });
      expect(t.itens.map((i: any) => [i.chave, i.sub, i.porque])).toEqual([
        ['papel', 'O papel que está guardado em Vencimentos', null], ['comprovantes', '2 pagamentos anotados, 1 com a foto do comprovante', null],
        ['matricula', 'Falta saber se o contrato está anotado nela', null],
      ]);
      expect(await oQueSaiu()).toEqual(NADA);
      expect((await ver(id)).visto).toBe(t.visto);
    });

    it('vai com "enviar", o número e o PIN; o advogado abre com o código, lê as perguntas e baixa o que foi marcado; e a loja vê que ele abriu', async () => {
      const id = await oVencido();
      const r = await mandar(id, await corpo(id, ['papel', 'comprovantes']));
      expect(r).toMatchObject({ feito: 'Mandada para Dr. Reis. Guardei o que foi e a hora.', pendente: false, repetido: false, pasta: { papeis: 2, frase: 'Mandada, e ainda não abriu', vale: true } });
      expect(l.correio.emails).toHaveLength(1);
      // O e-mail não diz do que se trata: qualquer um pode lê-lo.
      const email = l.correio.doEmail(DO_ADVOGADO.email);
      expect(`${email.assunto} ${email.texto}`).not.toMatch(/aluguel|Imobiliária|11\.000/i);

      const endereco = l.correio.enderecoPara(DO_ADVOGADO.email);
      await l.avulso.codigo(endereco);
      const { sessao, papel } = await l.avulso.abrir(endereco, l.correio.codigoPara(DO_ADVOGADO.whatsapp));
      expect(papel).toMatchObject({ titulo: 'Pasta do contrato: Aluguel da Loja Norte', arquivo: { nome: 'Pasta do contrato, Aluguel da Loja Norte, 2027-01-29.zip' } });
      expect(papel.texto).toContain('O contrato acabou há 90 dias, e o aluguel continua.');
      expect(papel.texto).not.toContain('matrícula');
      const bytes = await (await l.avulso.arquivo(endereco, sessao, papel.arquivo!.id))!.abrir();
      const pecas = abrirZipEmBytes(bytes);
      expect(Object.keys(pecas)).toEqual(['01 O que a loja pergunta.pdf', '02 Contrato de aluguel.pdf', '03 Os pagamentos dos últimos 12 meses.pdf', '04 Comprovante de 05-01-2027.jpg']);
      expect(textoDo(pecas['03 Os pagamentos dos últimos 12 meses.pdf'])).toMatch(/05\/12\/2026.*05\/01\/2027.*A soma.*22\.000,00/);
      expect(pecas['04 Comprovante de 05-01-2027.jpg'].toString()).toBe('foto de comprovante-de-janeiro');
      expect((await l.q(`select a.sha256 from pacote_avulso v join pacote_avulso_arquivo a on a.id = v.arquivo_id where v.tenant_id = $1`, [l.T]))[0].sha256).toBe(sha(bytes));

      const d = await l.abrir(id);
      expect(d.pastas).toMatchObject([{ para: 'Dr. Reis', papeis: 2, abriu: true, vale: true, tom: 'ok', quem: 'Sérgio Lima' }]);
      expect(d.historia[0]).toMatchObject({ frase: 'Mandou a pasta ao advogado, com 2 papéis', quem: 'Sérgio Lima' });
      expect((await l.listar()).pede.find((p: any) => p.contratoId === id).detalhe).toMatch(/^Venceu em 31\/10\/2026\. A pasta foi .+, e o advogado já abriu$/);
      // A trilha diz que foi, e só o presidente a lê; o que estava escrito não está nela.
      const trilha = await l.q(`select acao, detalhe from audit_log where tenant_id = $1 and acao like '%pasta%'`, [l.T]);
      expect(trilha).toMatchObject([{ acao: 'so_presidente_contrato_mandou_pasta' }]);
      expect(JSON.stringify(trilha)).not.toMatch(/Reis|11\.000|Imobiliária/);
    });

    it('o toque repetido manda uma vez, também dois ao mesmo tempo; com outros papéis, é recusado', async () => {
      const id = await oVencido();
      const d = await corpo(id, ['papel']);
      const r = await l.naMesmaHora(id, () => mandar(id, d), () => mandar(id, d));
      expect(r.map((x: any) => x.value?.repetido).sort()).toEqual([false, true]);
      expect(await mandar(id, { ...d, pin: '999999' })).toMatchObject({ repetido: true, feito: 'Mandada para Dr. Reis. Guardei o que foi e a hora.' });
      await expect(mandar(id, { ...d, itens: ['comprovantes'] })).rejects.toMatchObject(codigo('CHAVE_USADA'));
      expect(await oQueSaiu()).toEqual({ pastas: 1, links: 1 });
      expect(l.correio.emails).toHaveLength(1);
    });

    it('cada recusa diz o motivo, e nada sai: nem link, nem e-mail, nem tentativa do PIN', async () => {
      const id = await oVencido();
      const certo = await corpo(id, ['papel', 'comprovantes']);
      const casos: [string, Record<string, unknown>][] = [
        ['FALTA_A_FRASE', { escrito: 'enviar 3' }], ['FALTA_A_FRASE', { escrito: 'mandar 2' }], ['QUEM_RECEBE_MUDOU', { para: 'a'.repeat(64) }], ['PASTA_MUDOU', { visto: 'b'.repeat(64) }],
        ['PASTA_MUDOU', { itens: ['papel', 'boleto'] }], ['PIN_FORMATO', { pin: '1234' }],
      ];
      for (const [code, d] of casos) await expect(mandar(id, { ...certo, ...d, chave: randomUUID() })).rejects.toMatchObject(codigo(code));
      for (const d of [{ itens: [] }, { itens: ['papel', 'papel'] }, { itens: ['papel', 'exame'] }, { texto: 'outro texto' }, { chave: 'x' }, { pin: 604817 }])
        await expect(mandar(id, { ...certo, ...d })).rejects.toMatchObject({ status: 400 });
      // O contrato mudou depois de a tela abrir: a pessoa vê a pasta de novo.
      await l.rota('mudar', l.sergio, { id, body: { versao: (await l.linhaDe(id)).versao, valorCentavos: 1_150_000 } });
      await expect(mandar(id, certo)).rejects.toMatchObject(codigo('PASTA_MUDOU'));
      expect([await oQueSaiu(), l.correio.emails.length, await errosDoPin()]).toEqual([NADA, 0, 0]);
    });

    it('o PIN errado é contado e, na quinta vez, para', async () => {
      const id = await oVencido();
      const d = await corpo(id, ['papel']);
      for (const restam of [4, 3, 2, 1]) await expect(mandar(id, { ...d, pin: '111222' })).rejects.toMatchObject(codigo('PIN_ERRADO', { restam }));
      await expect(mandar(id, { ...d, pin: '111222' })).rejects.toMatchObject(codigo('PIN_BLOQUEADO'));
      await expect(mandar(id, d)).rejects.toMatchObject(codigo('PIN_BLOQUEADO'));
      expect([await oQueSaiu(), l.correio.emails.length]).toEqual([NADA, 0]);
    });

    it('é só do presidente: o gerente e a outra empresa não veem, não baixam e não mandam', async () => {
      const id = await oVencido();
      const d = await corpo(id, ['papel']);
      for (const f of [() => ver(id, l.paulo), () => mandar(id, d, l.paulo), () => l.pastaDoContrato.baixar(l.paulo, null, id, { itens: ['papel'] })])
        await expect(f()).rejects.toMatchObject({ status: 403 });
      for (const f of [() => ver(id, l.vizinha), () => mandar(id, d, l.vizinha), () => l.pastaDoContrato.baixar(l.vizinha, null, id, { itens: ['papel'] })])
        await expect(f()).rejects.toMatchObject(codigo('CONTRATO_NAO_ENCONTRADO'));
      await l.desligada(async () => {
        await expect(ver(id)).rejects.toMatchObject(codigo('CONTRATOS_DESLIGADOS'));
        await expect(mandar(id, d)).rejects.toMatchObject(codigo('CONTRATOS_DESLIGADOS'));
      });
      expect(await oQueSaiu()).toEqual(NADA);
    });

    it('sem o envio ligado, a tela diz isso, a pasta se baixa e ninguém a manda', async () => {
      const id = await oVencido();
      const d = await corpo(id, ['papel']);
      delete process.env.PACOTE_DO_CONTADOR;
      try {
        expect(await ver(id)).toMatchObject({ para: null, naoManda: { code: 'PACOTE_INDISPONIVEL', frase: 'O envio pelo Regem ainda não está ligado nesta conta. Baixe a pasta e entregue ao advogado.', onde: null } });
        await expect(mandar(id, d)).rejects.toMatchObject(codigo('PACOTE_INDISPONIVEL'));
        expect(Object.keys(await baixar(id, ['papel']))).toEqual(['01 O que a loja pergunta.pdf', '02 Contrato de aluguel.pdf']);
      } finally {
        process.env.PACOTE_DO_CONTADOR = '1';
      }
      expect((await l.abrir(id)).historia[0].frase).toBe('Baixou a pasta, com 1 papel');
      expect([await oQueSaiu(), await errosDoPin()]).toEqual([NADA, 0]);
      // Sem o contato do advogado, ela diz onde ele se escreve.
      await l.q(`update advogado set email = null where tenant_id = $1`, [l.T]);
      const sem = await ver(id);
      await l.q(`update advogado set email = $2 where tenant_id = $1`, [l.T, DO_ADVOGADO.email]);
      expect(sem).toMatchObject({ para: null, naoManda: { code: 'SEM_ADVOGADO', onde: { rota: '/vencimentos?parte=caixas' } } });
    });

    it('a foto que não abre para tudo: a pasta não sai dizendo que leva o que não leva', async () => {
      const id = await oVencido();
      l.fotos.falta = 'comprovante-de-janeiro';
      await expect(mandar(id, await corpo(id, ['papel', 'comprovantes']))).rejects.toMatchObject({ response: { code: 'ARQUIVO_NAO_ABRIU', message: 'Não consegui abrir o comprovante de 05/01/2027 agora. Tente de novo, ou desmarque.' } });
      await expect(baixar(id, ['comprovantes'])).rejects.toMatchObject(codigo('ARQUIVO_NAO_ABRIU'));
      expect([await oQueSaiu(), await errosDoPin()]).toEqual([NADA, 0]);
    });

    it('o e-mail que não saiu não vira "mandada"', async () => {
      const id = await oVencido();
      l.correio.proximos.email.push(422);
      const r = await mandar(id, await corpo(id, ['papel']));
      expect(r.pendente).toBe(true);
      expect(r.feito).not.toMatch(/^Mandada/);
      expect((await l.listar()).pede.find((p: any) => p.contratoId === id).detalhe).toBe('Venceu em 31/10/2026');
    });

    it('lembrar sai uma vez por dia; parar fecha o link; e a pasta de outro contrato não se acha por aqui', async () => {
      const id = await oVencido();
      const { pasta } = await mandar(id, await corpo(id, ['papel']));
      const no = (metodo: any, contrato = id, pastaId = pasta.id) => l.rota(metodo, l.sergio, { id: contrato, params: { pastaId } });
      expect(await no('lembrarPasta')).toEqual({ feito: 'Lembrado. Um lembrete por dia, no máximo.' });
      await no('lembrarPasta');
      expect(l.correio.emails).toHaveLength(2);
      const { id: outro } = await l.aluguel({ nome: 'Aluguel do depósito' });
      await expect(no('pararPasta', outro)).rejects.toMatchObject(codigo('PASTA_NAO_ENCONTRADA'));
      await expect(no('lembrarPasta', id, 'x')).rejects.toMatchObject(codigo('PASTA_NAO_ENCONTRADA'));
      const parado = { feito: 'O link não abre mais. Quem já baixou a pasta continua com ela.' };
      expect(await no('pararPasta')).toEqual(parado);
      expect(await no('pararPasta')).toEqual(parado);
      await expect(no('lembrarPasta')).rejects.toMatchObject(codigo('LINK_PARADO'));
      expect((await l.abrir(id)).pastas).toMatchObject([{ frase: 'Você parou o link', vale: false }]);
    });

    it('o contrato que só existe em Vencimentos também tem pasta, e a história dele aparece', async () => {
      const a = await l.peloLeitor(ALUGUEL);
      expect(await l.linhaDe(a.id)).toBeUndefined();
      expect(await mandar(a.id, await corpo(a.id, ['papel', 'garantias']))).toMatchObject({ repetido: false, pendente: false });
      expect(await l.linhaDe(a.id)).toMatchObject({ papel_id: a.id, versao: 0 });
      const d = await l.abrir(a.id);
      expect([d.versao, d.historia.map((h: any) => h.frase), d.pastas.length]).toEqual([0, ['Mandou a pasta ao advogado, com 2 papéis'], 1]);
      // A gravação seguinte continua valendo pela versão que a tela tinha.
      expect(await l.rota('mudar', l.sergio, { id: a.id, body: { versao: 0, comQuem: 'Monte Azul Imóveis' } })).toMatchObject({ versao: 1 });
    });

    it('o contrato sem pasta e o que já acabou recusam; o papel de sócio não se liga a contrato nenhum', async () => {
      const { id: internet } = await l.internet();
      await expect(ver(internet)).rejects.toMatchObject(codigo('NAO_CABE'));
      const id = await oVencido();
      const d = await corpo(id, ['papel']);
      await l.rota('encerrar', l.sergio, { id, body: { versao: (await l.linhaDe(id)).versao } });
      await expect(ver(id)).rejects.toMatchObject(codigo('JA_ENCERRADO'));
      await expect(mandar(id, d)).rejects.toMatchObject(codigo('JA_ENCERRADO'));

      const { id: proposta } = await l.guardar({ tipo: 'proposta', lojaId: null, nome: 'Exclusividade', acabaEm: '2027-02-05' });
      const socio: any = await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.NORTE, tipo: 'socio', nome: 'Contrato social' } as any, umPapel() as any);
      await expect(l.rota('papel', l.sergio, { id: proposta, body: { papelId: socio.id } })).rejects.toMatchObject(codigo('NAO_CABE'));
      expect((await ver(proposta)).itens.map((i: any) => i.porque)).toEqual(['Ainda não está guardado. Fotografe as páginas antes.', 'Faça antes a conta de um mês.']);
      await expect(baixar(proposta, ['papel'])).rejects.toMatchObject(codigo('NAO_DA_PARA_MANDAR'));
    });

    it('com a separação por empresa ligada no banco, o caminho inteiro anda', async () => {
      const id = await oVencido();
      const s = montarContratos(l.comBarreira);
      await comEmpresaNoBanco(l.T, async () => {
        const t = await s.pastaDoContrato.abrir(l.sergio, null, id);
        const d = { itens: ['papel', 'comprovantes'], para: t.para!.id, visto: t.visto, escrito: 'enviar 2', pin: PIN, chave: randomUUID() };
        expect(await s.pastaDoContrato.mandar(l.sergio, null, id, d)).toMatchObject({ pendente: false });
      });
      await expect(comEmpresaNoBanco(l.OUTRA, () => s.pastaDoContrato.abrir(l.sergio, null, id))).rejects.toBeDefined();
    });
  });
}
