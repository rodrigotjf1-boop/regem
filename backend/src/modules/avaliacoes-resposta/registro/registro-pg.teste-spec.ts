import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { paginasDoPdf } from '../../../common/abrir-pdf.teste-spec';
import { somarDias } from '../../../common/data';
import { AGORA, HOJE, naLoja, recusaDe, type BancoDasAvaliacoes, type LojaDoTeste, type QuemMexe } from '../banco-das-avaliacoes.teste-spec';
import type { AvaliacaoLa } from '../google/google-de-mentira.teste-spec';
import { GoogleLeituraRotina } from '../google/google-leitura.rotina';
import { Pecas } from '../pecas-da-resposta.teste-spec';
import { comWhatsapp, desculpaJaDada, osDoDesenho, PecasDaDesculpa, pessoa } from '../problemas/cenario-dos-problemas.teste-spec';
import { doPrototipo } from '../prototipo.teste-spec';
import { folhaDoRegistro, nomeDaLista, pdfDoRegistro } from './registro-pdf';
import { RegistroDoMesService, type FiltrosDoRegistro, type QueMes } from './registro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO DO MÊS (RC4), contra o banco: os números do protótipo, de onde sai cada linha, o que fica do Google depois dos 30 dias, a que a equipe
// anota e a lista que se baixa.

const PERFIL = 'accounts/11/locations/21';
const DIA = 86_400_000;

type AnotadaDoDesenho = { lugar: string; lojaId: string; dia: string; hora: string; oQue: string; feito: string; resolvida: string };
/** Tudo o que o protótipo mostra, gravado pelas tabelas de onde o servidor lê. */
export async function registroDoDesenho(banco: BancoDasAvaliacoes, anotar: (o: AnotadaDoDesenho) => Promise<unknown>): Promise<void> {
  const { NOTAS, OUTRAS } = doPrototipo();
  const lojaDe = (l: 'c' | 'n'): LojaDoTeste => (l === 'c' ? banco.centro : banco.norte);
  await comWhatsapp(banco);
  await osDoDesenho(banco);
  for (const n of NOTAS)
    if (n.lugar !== 'regem')
      await banco.deFora(n.lugar, lojaDe(n.loja), n.nota, n.txt || null, n.q, n.sit === 'respondida' ? { no_lugar: 'respondida', resposta: n.resp, respondida_em: naLoja(n.em!, '10:00') } : { proposta: n.sit === 'responder' ? n.resp : null });
  for (const x of OUTRAS) {
    const loja = lojaDe(x.loja);
    const [dia, hora] = x.q;
    if (x.lugar === 'Regem') {
      const p = await pessoa(banco, loja, { nome: 'Pessoa do Desenho', dia, hora, falou: null, caso: { status: 'resolvido', detalhe: JSON.stringify({ classificacao: { motivo: 'faltou', produtos: ['A sobremesa'] } }) } });
      await desculpaJaDada(banco, loja, p, { dia: x.em, nome: 'Pudim da casa', valor: 1400 });
    } else if (x.lugar === 'Google')
      await banco.q(`insert into avaliacao_registro (avaliacao_id, tenant_id, unidade_id, chegou_em, motivo, resolvida_dia, como) values ($1, $2, $3, $4, 'outro', $5, 'respondida')`, [randomUUID(), banco.T, loja.id, naLoja(dia, hora), x.em]);
    else if (x.lugar === 'iFood') await banco.deFora('ifood', loja, 2, 'O lanche chegou frio.', x.q, { no_lugar: 'respondida', resposta: 'Desculpe.', respondida_em: naLoja(x.em, '10:00') });
    else await anotar({ lugar: x.lugar === 'Balcão' ? 'balcao' : 'reclame_aqui', lojaId: loja.id, dia, hora, oQue: x.oque, feito: x.feito, resolvida: x.em });
  }
}

export function provaDoRegistro(banco: BancoDasAvaliacoes): void {
  const { T } = banco;
  let quem: QuemMexe;
  let r: RegistroDoMesService;
  const tela = (f: FiltrosDoRegistro = {}, u: AuthUser = quem.presidente, unidade: string | null = u.unidadeId ?? null) => r.tela(u, unidade, f);
  const ANOTADA = { lugar: 'balcao' as const, dia: '2027-01-12', hora: '12:40', oQue: 'Esperou na fila sem ser atendido', feito: '', resolvida: '' };
  const anotar = (o: { tentativa?: string; lojaId?: string; lugar?: any; dia?: string; hora?: string; oQue?: string; feito?: string; resolvida?: string } = {}, u: AuthUser = quem.presidente) =>
    r.anotar(u, u.unidadeId ?? null, { tentativa: randomUUID(), lojaId: banco.centro.id, ...ANOTADA, ...o });
  /** A lista que se baixa, já lida de volta do PDF. */
  const papel = async (u: AuthUser = quem.presidente, qual: QueMes = 'este') => {
    const folha = folhaDoRegistro(await r.mes(u, u.unidadeId ?? null, qual), u.nome ?? null, Date.now());
    return { folha, paginas: paginasDoPdf(await pdfDoRegistro(folha)) };
  };

  const doDesenho = () => registroDoDesenho(banco, anotar);

  describe('o registro do mês', () => {
    beforeEach(async () => {
      quem = await banco.quemMexe();
      r = new RegistroDoMesService(banco.db, banco.auditoria());
    });

    it('com o que o protótipo tem: os números dos dois meses, a ordem, o relógio dos 5 dias e os outros lugares são os dele', async () => {
      await doDesenho();
      const D = doPrototipo();
      const [este, anterior] = [await tela(), await tela({ mes: 'anterior' })];
      expect([este, anterior].map((t) => [t.numeros.total, t.numeros.abertas, t.numeros.demora])).toEqual(D.diz.registro);
      expect([este.mesDito, este.corrente, anterior.mesDito, anterior.corrente, este.anotaDesde]).toEqual(['janeiro de 2027', true, 'dezembro de 2026', false, '2026-12-01']);
      expect(este.faixa).toEqual({ tom: 'warn', titulo: `${este.numeros.abertas} reclamações abertas`, texto: 'A mais antiga é de 09/01.' });
      expect(anterior.faixa).toEqual({ tom: 'ok', titulo: 'Dezembro está fechado', texto: 'Todas as reclamações do mês foram resolvidas.' });
      const [primeira] = D.diz.relogio as string[];
      expect(este.outros.map((x) => x.texto)).toEqual([
        `A lei dá 5 dias para responder. ${D.diz.relogio.length} reclamações esperam; a primeira vence em ${primeira.slice(8)}/${primeira.slice(5, 7)}.`,
        'As 2 dos últimos 6 meses foram respondidas. Com menos da metade, aparece "Não Recomendada".', 'Quem participa tem 10 dias para responder cada uma. Nenhuma espera agora.',
      ]);
      // Cada linha: quando, onde, o que a loja fez e em que dia.
      const doMes = (t: typeof este) => t.itens.map((x) => [x.lugarNome, x.loja, x.dia, x.hora, x.resolvida]);
      const lugar = { regem: 'Regem', ifood: 'iFood', google: 'Google' };
      const nome = { c: 'Loja Centro', n: 'Loja Norte' };
      const esperadas = [
        ...D.CASOS.map((x) => ['Regem', nome[x.loja], ...x.q, x.em ?? null]),
        ...D.NOTAS.filter((n) => n.lugar !== 'regem' && n.nota <= 4 && n.txt && n.m !== 'outro').map((n) => [lugar[n.lugar], nome[n.loja], ...n.q, n.em ?? null]),
        ...D.OUTRAS.map((x) => [x.lugar, nome[x.loja], ...x.q, x.em]),
      ].sort((a, b) => `${b[2]} ${b[3]}`.localeCompare(`${a[2]} ${a[3]}`));
      expect([...doMes(este), ...doMes(anterior)]).toEqual(esperadas);
      expect(anterior.itens.map((x) => [x.assunto, x.feito, x.tipo])).toEqual(expect.arrayContaining([
        ['Esperou na fila sem ser atendido', 'O gerente pediu desculpa na hora', 'anotada'], ['Faltou a sobremesa', 'Desculpa e pudim da casa no próximo pedido', 'problema'],
        ['Reclamação do pedido', 'Respondida no Google', 'guardada'], ['O pedido chegou frio', 'Respondida no iFood', 'avaliacao'],
      ]));
      // Nem o nome, nem o telefone, nem uma frase do cliente (RC-14).
      const tudo = JSON.stringify([este, anterior]);
      for (const x of D.CASOS) expect(tudo).not.toContain(x.nome);
      for (const n of D.NOTAS) if (n.txt) expect(tudo).not.toContain(n.txt);
      expect(tudo).not.toMatch(/2198766|Demorou demais|Veio sem a carne/);
    });

    it('os filtros: a situação, o lugar e a busca sem acento; os números do mês não mudam com eles', async () => {
      await doDesenho();
      const inteira = await tela();
      expect(inteira.contagem).toEqual({ todas: inteira.numeros.total, aberta: inteira.numeros.abertas, resolvida: inteira.numeros.resolvidas });
      const abertas = await tela({ sit: 'aberta' });
      expect([abertas.itens.every((x) => !x.resolvida), abertas.total, abertas.contagem, abertas.numeros]).toEqual([true, inteira.numeros.abertas, inteira.contagem, inteira.numeros]);
      const doIfood = await tela({ lugar: 'ifood' });
      expect(new Set(doIfood.itens.map((x) => x.lugar))).toEqual(new Set(['ifood']));
      expect([doIfood.contagem.todas, doIfood.numeros.total]).toEqual([doIfood.total, inteira.numeros.total]);
      expect((await tela({ busca: 'COZÍNHA' })).itens.map((x) => x.feito)).toEqual(['Falta ouvir a cozinha']);
      expect(await tela({ busca: 'nada disso' })).toMatchObject({ total: 0, itens: [], mais: false });
      const curta = await tela({ limite: 3 });
      expect([curta.itens.length, curta.mais, curta.total]).toEqual([3, true, inteira.total]);
      expect(inteira.lugares.map((l) => l.nome)).toEqual(['Regem', 'iFood', 'Google', 'Reclame Aqui']);
      // O lugar escolhido fica na lista de escolhas, mesmo sem nenhuma no mês.
      expect((await tela({ lugar: 'telefone' })).lugares.map((l) => l.nome)).toContain('Telefone');
    });

    it('conta também a que não vira desculpa: a de saúde, a do pedido cancelado e a nota baixa sem motivo; a que não era reclamação, não', async () => {
      await comWhatsapp(banco);
      const q = { dia: '2027-01-12', falou: null } as const;
      const saude = await pessoa(banco, banco.centro, { ...q, hora: '20:01', caso: { status: 'aberto', mensagem: 'Passei mal depois de comer.' } });
      const saudeSemCaso = await pessoa(banco, banco.centro, { ...q, hora: '20:02', texto: 'Tive intoxicação alimentar.' });
      const cancelado = await pessoa(banco, banco.centro, { ...q, hora: '20:03', motivo: 'faltou' });
      await banco.q(`update pedido_externo set status = 'cancelado', cancelado_em = $2 where id = $1`, [cancelado.pedidoId, naLoja('2027-01-12', '20:30')]);
      await pessoa(banco, banco.centro, { ...q, hora: '20:04', motivo: 'gosto' });
      await pessoa(banco, banco.centro, { ...q, hora: '20:05', caso: { status: 'resolvido', detalhe: JSON.stringify({ classificacao: { motivo: 'nao', produtos: [] } }) } });
      // A do pedido do iFood entra pela avaliação de lá, e não por aqui.
      await pessoa(banco, banco.centro, { ...q, hora: '20:06', canal: 'ifood', motivo: 'faltou' });
      const t = await tela();
      expect(t.itens.map((x) => [x.hora, x.assunto, x.feito, x.resolvida, x.tipo])).toEqual([
        ['20:04', 'Reclamação do pedido', 'Ficou sem resposta', null, 'guardada'], ['20:03', 'Faltou algo no pedido', 'O pedido foi cancelado', '2027-01-12', 'guardada'],
        ['20:02', 'Reclamação do pedido', 'Ficou sem resposta', null, 'guardada'], ['20:01', 'Reclamação do pedido', 'A equipe está cuidando em Atendimento', null, 'atendimento'],
      ]);
      expect([t.itens[3].id, t.itens[2].id]).toEqual([saude.casoId, saudeSemCaso.pedidoId]);
      expect(JSON.stringify([t, (await papel()).paginas])).not.toMatch(/passei mal|intoxica|tempero/i);
      await banco.q(`update atendimento_chamado set status = 'resolvido', resolvido_em = $2 where id = $1`, [saude.casoId, naLoja('2027-01-13', '09:00')]);
      expect((await tela()).itens[3]).toMatchObject({ feito: 'Resolvida em Atendimento', resolvida: '2027-01-13' });
    });

    it('o que chegou pelo iFood e pela 99 sem ser avaliação: uma linha por pedido, com o que o aplicativo mandou e sem nada do cliente', async () => {
      await comWhatsapp(banco);
      const pedido = (numero: string, canal: string, o: { loja?: LojaDoTeste; t?: string } = {}) => banco.pedido(o.loja ?? banco.centro, numero, { canal, dia: '2027-01-12', entrou: '19:00', ...(o.t ? { t: o.t } : {}) });
      const caso = (pedidoId: string | null, hora: string, o: Record<string, unknown>, loja: LojaDoTeste = banco.centro) => banco.novo('atendimento_chamado', {
        tenant_id: T, unidade_id: loja.id, tipo: 'disputa', canal: 'ifood', status: 'resolvido', pedido_id: pedidoId, cliente: 'Fulana de Tal', mensagem: 'Cadê o meu lanche, estou esperando na portaria', criado_em: naLoja('2027-01-12', hora),
        resolvido_em: o.status === 'aberto' ? null : naLoja('2027-01-12', '23:50'), ...o,
      });
      const disputa = (tipo: string | null, encerramento: unknown = null) => JSON.stringify({ plataforma: 'ifood', ...(tipo ? { disputa: { tipo, mensagem: 'Cadê o meu lanche' } } : {}), encerramento });
      const marca = (motivo: string, produtos: string[] = []) => JSON.stringify({ classificacao: { motivo, produtos } });
      const demora = await pedido('7001', 'ifood');
      await caso(demora, '20:01', { detalhe: disputa('DELAY', { proposta: { tipo: 'ADDITIONAL_TIME' } }), decisao: 'proposta_aceita' });
      const chat = await caso(demora, '20:40', { tipo: 'chat', status: 'aberto', detalhe: marca('faltou', ['A batata']) });
      const norte = await caso(await pedido('7002', 'ifood', { loja: banco.norte }), '20:02', { detalhe: disputa('AFTER_DELIVERY_PARTIALLY'), decisao: 'aceito' }, banco.norte);
      await caso(await pedido('7003', 'ifood'), '20:03', { detalhe: disputa('PREPARATION_TIME'), decisao: 'aceito' });
      await caso(await pedido('7004', '99food'), '20:04', { canal: '99food', tipo: 'reembolso_99', detalhe: '{}', decisao: 'recusado_automatico' });
      await caso(await pedido('7005', '99food'), '20:05', { canal: '99food', tipo: 'chat', detalhe: marca('nao') });
      await caso(await pedido('7006', 'ifood'), '20:06', { tipo: 'chat', detalhe: '{}' });
      // O mesmo pedido com a avaliação no iFood: conta uma vez, pela avaliação.
      const avaliado = await pedido('7007', 'ifood');
      await banco.deFora('ifood', banco.centro, 2, 'O lanche chegou frio.', ['2027-01-12', '22:00'], { pedido_id: avaliado });
      await caso(avaliado, '20:07', { detalhe: disputa('AFTER_DELIVERY'), decisao: 'aceito' });
      const t = await tela();
      expect(t.itens.map((x) => [x.hora, x.lugarNome, x.loja, x.assunto, x.feito, x.resolvida, x.tipo])).toEqual([
        ['22:00', 'iFood', 'Loja Centro', 'O pedido chegou frio', expect.stringMatching(/^Falta responder/), null, 'avaliacao'],
        ['20:04', '99', 'Loja Centro', 'Pediu o dinheiro de volta', 'A loja não aceitou', '2027-01-12', 'atendimento'],
        ['20:02', 'iFood', 'Loja Norte', 'Pediu de volta uma parte do dinheiro', 'A loja aceitou', '2027-01-12', 'atendimento'],
        ['20:01', 'iFood', 'Loja Centro', 'Faltou a batata', 'A equipe está cuidando em Atendimento', null, 'atendimento'],
      ]);
      expect([t.itens[3].id, t.itens[2].id]).toEqual([chat, norte]);
      expect(t.lugares.map((l) => l.nome)).toEqual(['iFood', '99']);
      expect((await tela({ lugar: '99food' })).itens.map((x) => x.hora)).toEqual(['20:04']);
      // Nem o que a pessoa escreveu, nem o nome dela, na tela e no papel; e o gerente só vê a loja dele.
      expect(JSON.stringify([t, (await papel()).paginas])).not.toMatch(/Fulana|portaria|Cadê/);
      expect((await tela({}, quem.gerente)).itens.map((x) => x.hora)).toEqual(['22:00', '20:04', '20:01']);
    });

    it('passaram os 5 dias: continua aberta até a loja dizer que falou com a pessoa', async () => {
      await comWhatsapp(banco);
      const p = await pessoa(banco, banco.centro, { dia: '2027-01-05' });
      const vencida = await tela();
      expect(vencida.itens[0]).toMatchObject({ tipo: 'problema', id: p.pedidoId, feito: 'Passaram os 5 dias sem resposta', resolvida: null });
      expect(vencida.outros[0]).toMatchObject({ tom: 'crit', texto: expect.stringContaining('1 reclamação espera; a primeira venceu em 10/01.') });
      const { problemas } = new PecasDaDesculpa(banco);
      const antes: any = await problemas.detalhe(quem.gerente, banco.centro.id, p.pedidoId);
      expect([antes.sit, antes.podeEncerrar, antes.podeMandar]).toEqual(['nao', true, false]);
      const depois: any = await problemas.naoMandar(quem.gerente, banco.centro.id, p.pedidoId, { versao: antes.versao, motivo: 'falei' });
      expect([depois.podeEncerrar, depois.podeVoltarAtras]).toEqual([false, false]);
      const t = await tela();
      expect([t.itens[0].feito, t.itens[0].resolvida, t.outros[0].tom]).toEqual(['A loja falou com a pessoa', HOJE, 'ok']);
    });

    it('a que ainda dá para responder não se encerra por esse botão, e quem já recebeu a desculpa também não', async () => {
      await comWhatsapp(banco);
      const { problemas } = new PecasDaDesculpa(banco);
      const [aberta, dada] = [await pessoa(banco, banco.centro), await pessoa(banco, banco.centro)];
      await desculpaJaDada(banco, banco.centro, dada, { dia: HOJE, hora: '09:00' });
      for (const p of [aberta, dada]) expect(((await problemas.detalhe(quem.presidente, null, p.pedidoId)) as any).podeEncerrar).toBe(false);
    });

    describe('o que veio do Google', () => {
      let pecas: Pecas;
      let rotina: GoogleLeituraRotina;
      const nova = (reviewId: string, dia: string, o: Partial<AvaliacaoLa> = {}): AvaliacaoLa => {
        const quando = naLoja(dia, '20:00');
        return { reviewId, starRating: 'TWO', comment: 'Esperei demais por uma mesa.', createTime: quando, updateTime: quando, reviewer: { displayName: 'Nome de Quem Avaliou' }, ...o };
      };
      const respondida = (dia: string) => ({ reviewReply: { comment: 'Sentimos muito.', updateTime: naLoja(dia, '11:00'), reviewReplyState: 'APPROVED' } });
      const guardadas = () => banco.q(`select motivo, resolvida_dia::text as dia, como from avaliacao_registro where tenant_id = $1 order by chegou_em`, [T]);
      const linhasDe = (t: Awaited<ReturnType<typeof tela>>) => t.itens.map((x) => [x.dia, x.assunto, x.feito, x.resolvida]);
      const ler = async (dia: string): Promise<void> => {
        const em = AGORA.getTime() + (Date.parse(dia) - Date.parse(HOJE));
        jest.setSystemTime(em);
        await rotina.volta(em, T);
      };
      beforeEach(async () => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        pecas = new Pecas(banco);
        rotina = new GoogleLeituraRotina(banco.db, pecas.ligacao);
        await pecas.googleLigado(banco.centro, PERFIL);
      });
      afterEach(() => {
        jest.restoreAllMocks();
        for (const k of ['GOOGLE_AVALIACOES', 'GOOGLE_AVALIACOES_CLIENT_ID', 'GOOGLE_AVALIACOES_CLIENT_SECRET']) delete process.env[k];
      });

      it('o texto sai em 30 dias, e a linha do registro fica igual: o dia, o assunto e o que a loja fez', async () => {
        pecas.google.avaliacoes[PERFIL] = [
          nova('a1', '2026-12-20', respondida('2026-12-21')), nova('a2', '2026-12-21', { comment: 'A mesa estava suja.' }), nova('a3', '2026-12-22', { comment: 'Só xingando mesmo.' }),
          nova('a4', '2026-12-23', { starRating: 'FIVE', comment: 'Tudo ótimo.' }), nova('a5', '2026-12-24', { comment: undefined }),
        ];
        await ler(HOJE);
        await banco.q(`update avaliacao_externa set dispensada_em = $2, dispensada_motivo = 'xingamento', dispensada_por_nome = 'Gil Gerente' where tenant_id = $1 and texto like 'Só xing%'`, [T, naLoja(HOJE, '10:30')]);
        await ler(somarDias(HOJE, 1));
        const antes = await tela({ mes: 'anterior' });
        expect(antes.itens.map((x) => x.tipo)).toEqual(['avaliacao', 'avaliacao', 'avaliacao']);
        expect(linhasDe(antes).filter((l) => l[3])).toEqual([['2026-12-22', 'Reclamação do pedido', 'A loja escolheu não responder', HOJE], ['2026-12-20', 'O pedido chegou atrasado', 'Respondida no Google', '2026-12-21']]);
        expect(await guardadas()).toEqual([
          { motivo: 'atraso', dia: '2026-12-21', como: 'respondida' }, { motivo: 'outro', dia: null, como: null }, { motivo: 'outro', dia: HOJE, como: 'nao_respondeu' },
        ]);
        // 28 de janeiro: as de dezembro passaram dos 30 dias, e o mês anterior ainda é dezembro.
        await ler('2027-01-28');
        expect(await banco.q(`select 1 from avaliacao_externa where tenant_id = $1`, [T])).toHaveLength(0);
        const depois = await tela({ mes: 'anterior' });
        expect(depois.itens.map((x) => x.tipo)).toEqual(['guardada', 'guardada', 'guardada']);
        expect(linhasDe(depois)).toEqual([
          ['2026-12-22', 'Reclamação do pedido', 'A loja escolheu não responder', HOJE], ['2026-12-21', 'Reclamação do pedido', 'Ficou sem resposta', null],
          ['2026-12-20', 'O pedido chegou atrasado', 'Respondida no Google', '2026-12-21'],
        ]);
        expect(depois.numeros).toEqual(antes.numeros);
        expect(JSON.stringify(await banco.q(`select * from avaliacao_registro where tenant_id = $1`, [T]))).not.toMatch(/Esperei|suja|xingando|Nome de Quem/);
      });

      it('mudou a nota para boa, ou o perfil não era o da loja: sai do registro. Desligar o Google não apaga o que a loja fez', async () => {
        pecas.google.avaliacoes[PERFIL] = [nova('b1', '2027-01-10'), nova('b2', '2027-01-11')];
        await ler(HOJE);
        expect((await guardadas()).map((x) => x.motivo)).toEqual(['atraso', 'atraso']);
        pecas.google.avaliacoes[PERFIL][0] = nova('b1', '2027-01-10', { starRating: 'FIVE', comment: 'Voltei e foi ótimo.', updateTime: naLoja(HOJE, '09:00') });
        await ler(somarDias(HOJE, 1));
        expect(await guardadas()).toHaveLength(1);
        await pecas.ligacao.desligar(quem.presidente, banco.centro.id);
        expect([await guardadas(), (await tela()).itens.map((x) => x.tipo)]).toEqual([[{ motivo: 'atraso', dia: null, como: null }], ['guardada']]);
        // Ligado de novo, em outro perfil: o de antes não era o desta loja.
        await banco.q(`delete from avaliacao_google where tenant_id = $1`, [T]);
        pecas.google.aceita = true;
        await pecas.googleLigado(banco.centro, 'accounts/11/locations/77');
        await pecas.ligacao.escolher(quem.presidente, { lojaId: banco.centro.id, perfil: PERFIL });
        expect(await guardadas()).toHaveLength(0);
      });
    });

    describe('a que a equipe anota', () => {
      it('entra na lista com o que foi feito; a do gerente é só da loja dele, e ninguém vê a de outra empresa', async () => {
        const a = await anotar({ lojaId: banco.norte.id, feito: 'O gerente pediu desculpa na hora', resolvida: '2027-01-12' }, quem.gerenteDoNorte);
        expect(a).toEqual({
          id: expect.any(String), lugar: 'balcao', lugarNome: 'Balcão', lojaId: banco.norte.id, loja: 'Loja Norte', dia: '2027-01-12', hora: '12:40', oQue: ANOTADA.oQue, feito: 'O gerente pediu desculpa na hora',
          resolvida: '2027-01-12', por: 'Nara Gerente', anotadaDia: HOJE, mudadaPor: null, mudadaDia: null, versao: 1,
        });
        expect((await tela({}, quem.gerenteDoNorte)).itens).toMatchObject([{ tipo: 'anotada', id: a.id, assunto: ANOTADA.oQue, feito: 'O gerente pediu desculpa na hora', resolvida: '2027-01-12' }]);
        expect((await tela({}, quem.gerente)).total).toBe(0);
        for (const fazer of [() => r.anotada(quem.gerente, banco.centro.id, a.id), () => r.mudar(quem.gerente, banco.centro.id, a.id, { ...ANOTADA, versao: 1 }), () => r.tirar(quem.gerente, banco.centro.id, a.id, { versao: 1 })])
          await recusaDe(fazer(), 'RECLAMACAO_NAO_ENCONTRADA');
        await recusaDe(anotar({ lojaId: banco.norte.id }, quem.gerente), 'LOJA_NAO_ENCONTRADA');
        const outraLoja = await banco.novo('unidade', { tenant_id: banco.T2, nome: 'Loja da outra empresa' });
        const deFora = await banco.usuario(banco.T2, 'Outra Presidente', 'presidente', null);
        await recusaDe(r.anotada(deFora, null, a.id), 'RECLAMACAO_NAO_ENCONTRADA');
        expect((await r.tela(deFora, null)).total).toBe(0);
        await banco.q(`delete from unidade where id = $1`, [outraLoja]);
        const [linha] = await banco.trilha('avaliacao_reclamacao_anotada', quem.gerenteDoNorte);
        expect(linha).toEqual({ loja: banco.norte.id, quem: quem.gerenteDoNorte.colaboradorId, detalhe: expect.objectContaining({ lugar: 'balcao', dia: '2027-01-12', resolvida: '2027-01-12' }) });
        expect(JSON.stringify(linha)).not.toMatch(/fila|desculpa/);
      });

      it('o mesmo toque duas vezes guarda uma só; com outra coisa escrita, recusa', async () => {
        const tentativa = randomUUID();
        const [a, b] = await Promise.all([anotar({ tentativa }), anotar({ tentativa })]);
        expect(b.id).toBe(a.id);
        // Dois meses depois, o dia já não se anota, e a repetição do mesmo toque continua valendo.
        jest.setSystemTime(AGORA.getTime() + 60 * DIA);
        expect((await anotar({ tentativa })).id).toBe(a.id);
        jest.setSystemTime(AGORA);
        await recusaDe(anotar({ tentativa, oQue: 'Outra coisa que aconteceu' }), 'PEDIDO_USADO');
        await recusaDe(anotar({ tentativa, lojaId: banco.norte.id }), 'PEDIDO_USADO');
        expect(await banco.q(`select 1 from avaliacao_reclamacao where tenant_id = $1`, [T])).toHaveLength(1);
        expect(await banco.trilha('avaliacao_reclamacao_anotada', quem.presidente)).toHaveLength(1);
      });

      it('mudar confere a versão e mostra como ficou; tirar some da lista e da conta, e a linha fica com quem tirou', async () => {
        const a = await anotar({ lugar: 'consumidor' });
        expect((await tela()).outros[2].texto).toContain('1 reclamação espera; a primeira vence em 22/01.');
        const nova = { ...ANOTADA, lugar: 'consumidor' as const, feito: 'Respondida no site', resolvida: HOJE };
        const m = await r.mudar(quem.gerente, banco.centro.id, a.id, { ...nova, versao: 1 });
        expect(m).toMatchObject({ versao: 2, feito: 'Respondida no site', resolvida: HOJE, por: 'Paula Presidente', mudadaPor: 'Gil Gerente', mudadaDia: HOJE });
        // A resposta se perdeu e a tela mandou de novo: é a mesma mudança.
        expect((await r.mudar(quem.gerente, banco.centro.id, a.id, { ...nova, versao: 1 })).versao).toBe(2);
        const e = await recusaDe(r.mudar(quem.presidente, null, a.id, { ...ANOTADA, versao: 1 }), 'RECLAMACAO_MUDOU');
        expect(e.details.reclamacao).toMatchObject({ versao: 2, feito: 'Respondida no site' });
        expect((await tela()).outros[2]).toMatchObject({ tom: 'ok', texto: expect.stringContaining('Nenhuma espera agora.') });
        await recusaDe(r.tirar(quem.presidente, null, a.id, { versao: 1 }), 'RECLAMACAO_MUDOU');
        for (let i = 0; i < 2; i++) expect(await r.tirar(quem.presidente, null, a.id, { versao: 2 })).toEqual({ tirada: true });
        await recusaDe(r.anotada(quem.presidente, null, a.id), 'RECLAMACAO_NAO_ENCONTRADA');
        expect((await tela()).numeros.total).toBe(0);
        expect(await banco.q(`select tirada_em is not null as tirada, mudada_por_nome as por from avaliacao_reclamacao where id = $1`, [a.id])).toEqual([{ tirada: true, por: 'Paula Presidente' }]);
        expect(await banco.trilha('avaliacao_reclamacao_tirada', quem.presidente)).toHaveLength(1);
      });

      it.each([
        [{ dia: '2026-11-30' }, /este mês e o anterior/], [{ dia: '2027-02-30' }, /Escolha o dia/], [{ dia: HOJE, hora: '10:01' }, /ainda não passaram/], [{ dia: '2027-01-15' }, /ainda não passaram/],
        [{ oQue: '  oi ' }, /Conte o que aconteceu/], [{ oQue: 'x'.repeat(201) }, /até 200 letras/], [{ feito: 'x'.repeat(301) }, /até 300 letras/], [{ feito: 'ok' }, /Conte o que a loja fez/],
        [{ resolvida: '2027-01-13' }, /conte o que foi feito/], [{ feito: 'Pediu desculpa', resolvida: '2027-01-11' }, /entre o dia/], [{ feito: 'Pediu desculpa', resolvida: '2027-01-15' }, /entre o dia/],
        [{ oQue: 'Ligou do 21 99999-0000' }, /Tire o telefone/], [{ feito: 'Respondida em https://teste.example/r/1' }, /Tire o telefone, o e-mail ou o link/], [{ oQue: 'A dona Beatriz esperou na fila' }, /Tire o nome "Beatriz"/],
      ])('recusa %j', async (o, frase) => {
        const e = await recusaDe(anotar(o as any), 'RECLAMACAO_INVALIDA');
        expect(e.message).toMatch(frase);
        expect(await banco.q(`select 1 from avaliacao_reclamacao where tenant_id = $1`, [T])).toHaveLength(0);
      });

      it('nem o nome de quem trabalha na loja, nem o de quem comprou nesses dias', async () => {
        await banco.pedido(banco.centro, '3001', { dia: '2027-01-12', cliente: 'Quitéria Compradora' });
        await banco.pedido(banco.centro, '3002', { dia: '2027-01-12', cliente: 'Mesa 4' });
        for (const oQue of ['Quitéria esperou na fila', 'O Gil foi grosso no balcão']) expect((await recusaDe(anotar({ oQue }), 'RECLAMACAO_INVALIDA')).message).toMatch(/^Tire o nome/);
        // "Mesa" é o que se escreveu no lugar do nome, e não uma pessoa.
        expect((await anotar({ oQue: 'Mesa suja quando a pessoa sentou' })).oQue).toBe('Mesa suja quando a pessoa sentou');
        // A hora em que ela chegou vale até o minuto de agora.
        expect((await anotar({ dia: HOJE, hora: '10:00' })).hora).toBe('10:00');
      });
    });

    describe('a lista que se baixa', () => {
      it('as mesmas linhas e contas da tela, com quem baixou, e sem o nome, o telefone nem uma frase do cliente', async () => {
        await doDesenho();
        const { folha, paginas } = await papel();
        const t = await tela();
        expect([folha.titulo, folha.lojas, folha.baixada]).toEqual(['Reclamações de janeiro de 2027', 'Loja Centro, Loja Norte', 'Baixada em 14/01/2027, às 10:00, por Paula Presidente. O mês ainda não acabou']);
        expect(folha.linhas.map((l) => [l.assunto, l.feito])).toEqual(t.itens.map((x) => [x.assunto, x.feito]));
        expect(folha.linhas[0].onde).toMatch(/ · Loja (?:Centro|Norte)$/);
        const texto = paginas.join('\n');
        for (const parte of ['Reclamações de janeiro de 2027', 'Em média, ', 'Quando', 'O que foi feito', 'Folha 1 de', 'Aberta', 'Resolvida em']) expect(texto).toContain(parte);
        const D = doPrototipo();
        for (const x of D.CASOS) expect(texto).not.toContain(x.nome);
        for (const n of D.NOTAS) if (n.txt) expect(texto.replace(/\s+/g, ' ')).not.toContain(n.txt);
        expect(texto).not.toMatch(/2198766|Demorou/);
        const dezembro = await papel(quem.gerenteDoNorte, 'anterior');
        const doNorte = (l: { loja: string; q: [string, string] }[]) => l.filter((x) => x.loja === 'n' && x.q[0] < '2027').length;
        expect([dezembro.folha.baixada, dezembro.folha.lojas, dezembro.folha.linhas.length]).toEqual(['Baixada em 14/01/2027, às 10:00, por Nara Gerente', 'Loja Norte', doNorte(D.OUTRAS) + doNorte(D.CASOS)]);
        // Com uma loja só, o nome dela está no alto, e não em cada linha.
        expect(dezembro.folha.linhas[0].onde).not.toContain('Loja');
        expect(nomeDaLista(dezembro.folha)).toBe('Reclamações de dezembro de 2026 - Loja Norte.pdf');
      });

      it('com muitas, passa para a folha seguinte sem cortar nenhuma; sem nenhuma, a folha diz que não houve', async () => {
        const vazia = await papel();
        expect([vazia.paginas.length, vazia.folha.linhas.length]).toEqual([1, 0]);
        expect(vazia.paginas[0]).toMatch(/Nenhuma reclamação/);
        for (let i = 0; i < 60; i++)
          await banco.novo('avaliacao_reclamacao', { tenant_id: T, unidade_id: banco.centro.id, tentativa: randomUUID(), lugar: 'telefone', chegou_em: naLoja('2027-01-12', `10:${String(i).padStart(2, '0')}`), o_que: `Assunto ${1000 + i} que ocupa um pouco mais do que uma linha da folha` });
        const { paginas } = await papel();
        expect(paginas.length).toBeGreaterThan(1);
        const texto = paginas.join('\n');
        for (let i = 0; i < 60; i++) expect(texto.split(`Assunto ${1000 + i}`)).toHaveLength(2);
        paginas.forEach((p, i) => expect(p).toContain(`Folha ${i + 1} de ${paginas.length}`));
      });
    });

    it('quem lê é o presidente e o gerente, e só com a peça ligada', async () => {
      await recusaDe(tela({}, quem.supervisora), 'SO_LEITURA');
      await recusaDe(r.mes(quem.supervisora, banco.centro.id), 'SO_LEITURA');
      await recusaDe(anotar({}, quem.supervisora), 'SO_LEITURA');
      const antes = process.env.AVALIACOES_COM_RESPOSTA;
      delete process.env.AVALIACOES_COM_RESPOSTA;
      try {
        await recusaDe(tela(), 'AVALIACOES_INDISPONIVEL');
        await recusaDe(anotar(), 'AVALIACOES_INDISPONIVEL');
      } finally {
        process.env.AVALIACOES_COM_RESPOSTA = antes;
      }
    });
  });
}
