import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { BoletoLido } from '../../common/boleto';
import { semAsQueEsperamOComprovante } from '../../common/contas-conferidas';
import { FRASES_DO_DOCUMENTO } from '../../common/documento-por-foto';
import { FRASES_DA_NOTA } from '../../common/nota-por-foto';
import { MisterDocumentosService } from '../mister/mister-documentos.service';
import { MisterNotasService } from '../mister/mister-notas.service';
import { FRASES_DO_JA_PAGUEI, NAO_CONFERI, OUTRA_FOTO_NA_SEGURADA } from './contas-na-conversa';
import { boletoDeTeste, cnpjDeTeste, contaDeConsumo, DIA, emDias, montarContas, PIN, pixDeTeste, URL_PG, type ContasDeTeste, type EmpresaDeTeste } from './contas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONTAS A PAGAR PELO MISTER contra o Postgres — a foto do boleto, os botões, "Já paguei", o vencimento, a nota, o cupom e a compra de
// outro lugar, com a conferência ligada. Os serviços do Mister são os de verdade; de mentira, só o WhatsApp e a leitura da IA. O que se
// prova: entra sozinha só a conta em que quem recebe foi comparado; nada é pago pela conversa; e a palavra da pessoa não vira baixa.
// Sem TEST_PG_URL fica pulada. Dados inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — contas-pelo-mister-pg.spec PULADO');
jest.setTimeout(180_000);

const TELEFONE = '5500000000000';
const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
interface Dita { texto: string; botoes?: { id: string; titulo: string }[] }
const botoes = (d: Dita): string[] => (d.botoes ?? []).map((x) => x.titulo);
const tipos = (conta: any): string[] => conta.motivos.map((m: any) => m.tipo);

/** O que a IA leria do papel. */
interface PapelLido { nome?: string | null; cnpj?: string | null; boleto?: BoletoLido; centavos?: number; vencimento?: string | null; tipo?: 'boleto' | 'conta'; pix?: string }
const leitura = (p: PapelLido) => {
  const centavos = p.boleto?.valorCentavos ?? p.centavos ?? null;
  return {
    tipo: p.tipo ?? 'boleto', linhaDigitavel: p.boleto?.linhaDigitavel ?? null, beneficiario: p.nome ?? null, cnpj: p.cnpj ?? null,
    valor: centavos == null ? null : (centavos / 100).toFixed(2).replace('.', ','), vencimento: p.vencimento === undefined ? (p.boleto?.vencimento ?? null) : p.vencimento,
    legivel: true, pixCopiaECola: p.pix ?? null,
  };
};

descrever('Contas a pagar pelo Mister (Postgres)', () => {
  let b: ContasDeTeste;
  let documentos: MisterDocumentosService;
  let notas: MisterNotasService;
  const ditas: Dita[] = [];
  const mister = { lido: {} as unknown, modo: 'sozinho' as 'sozinho' | 'perguntar' };
  const antes = process.env.MISTER_DOCUMENTOS;

  beforeAll(async () => {
    b = montarContas('pelo_mister');
    await b.subir();
    const numero = { baixarMidia: async () => ({ buffer: FOTO }), enviar: async (_telefone: string, m: Dita) => void ditas.push(m) } as any;
    const ia = { temAcesso: async () => true, pedir: async () => ({ texto: JSON.stringify(mister.lido), parou: 'end_turn' }) } as any;
    const conversa = { daEmpresa: async () => ({ documentosLigado: true, documentosModo: mister.modo }) } as any;
    notas = new MisterNotasService(b.db, numero, ia, {} as any, b.financeiro, {} as any, b.auditoria, undefined, undefined, undefined, undefined, undefined, b.peloMister);
    documentos = new MisterDocumentosService(b.db, numero, ia, b.financeiro, conversa, undefined, b.auditoria, notas, undefined, undefined, undefined, b.peloMister);
  });
  afterAll(async () => {
    if (antes === undefined) delete process.env.MISTER_DOCUMENTOS;
    else process.env.MISTER_DOCUMENTOS = antes;
    await b?.descer();
  });
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    process.env.CONTAS_CONFERIDAS = '1';
    process.env.MISTER_DOCUMENTOS = '1';
    mister.modo = 'sozinho';
  });

  /** O presidente manda a foto; volta o que o Mister disse e o documento que ficou. */
  async function manda(e: EmpresaDeTeste, p: PapelLido, encaminhada = false): Promise<{ dita: Dita; id: string }> {
    mister.lido = leitura(p);
    const wamid = `wamid.${randomUUID()}`;
    const jaDitas = ditas.length;
    const quem = { telefone: TELEFONE, tenantId: e.t, colaboradorId: e.paulo.colaboradorId, unidadeId: e.centro, nivel: 'presidente', nome: 'Paulo' } as any;
    expect(await documentos.receber(quem, { tipo: 'imagem', id: 'midia', mime: 'image/jpeg', ...(encaminhada ? { encaminhada } : {}) } as any, wamid)).toBe(true);
    expect(ditas.length - jaDitas).toBe(1);
    const [d] = await b.q(`select id::text as id from mister_documento where tenant_id = $1 and wamid = $2`, [e.t, wamid]);
    return { dita: ditas[ditas.length - 1], id: d?.id };
  }
  /** O toque num botão, com o id como veio na mensagem. */
  async function toca(e: EmpresaDeTeste, botaoId: string, quem = e.paulo): Promise<Dita> {
    const jaDitas = ditas.length;
    const vinculos = [{ tenantId: e.t, colaboradorId: quem.colaboradorId, unidadeId: e.centro, nivel: quem.categoria, empresa: 'Teste' }];
    expect(await documentos.responderBotao(botaoId, { telefone: TELEFONE, vinculos, wamid: `wamid.${randomUUID()}` } as any)).toBe(true);
    expect(ditas.length - jaDitas).toBe(1);
    return ditas[ditas.length - 1];
  }
  const doc = async (id: string) => (await b.q(`select situacao, motivo, titulo_id::text as titulo, dados from mister_documento where id = $1`, [id]))[0];
  /** Um fornecedor do cadastro que já teve um boleto pago, no banco 001. */
  async function conhecido(e: EmpresaDeTeste, nome: string, n: number, centavos = 50_000, vezes = 1): Promise<{ id: string; cnpj: string }> {
    const cnpj = cnpjDeTeste(n);
    const id = await b.fornecedor(e, { nome, cnpj, telefone: '(11) 3000-0000' });
    await b.pagou(e, id, { banco: '001', centavos, vezes });
    return { id, cnpj };
  }

  // ── a foto ──

  describe('a foto do boleto', () => {
    it('com tudo conferido entra sozinha, uma vez, com "Desfazer"; nada é pago', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Sabor do Sul', 201);
      const { dita, id } = await manda(e, { nome: 'Sabor do Sul Ltda', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 48_000, vencimento: emDias(6) }) });
      expect(dita.texto).toContain('📄 Boleto · Sabor do Sul Ltda');
      expect(dita.texto).toContain('quem recebe é Sabor do Sul, do seu cadastro: o mesmo CNPJ e um banco que já era dele. Lancei nas contas a pagar.');
      expect(botoes(dita)).toEqual(['Desfazer', 'Ver o PDF']);

      const conta = await b.contaDoDocumento(id);
      expect(conta).toMatchObject({ situacao: 'lancada', origem: 'foto', lancada_como: 'sozinha', fornecedor_id: f.id, achado_por: 'cnpj', motivos: [] });
      expect(await b.trilha(conta.id)).toEqual(['chegou', 'conferida', 'lancada_sozinha']);
      expect(await doc(id)).toMatchObject({ situacao: 'lancado', titulo: conta.titulo_id });
      expect((await b.titulos(e.t)).find((t) => t.id === conta.titulo_id)).toMatchObject({ status: 'aberto', valor: '480.00', vencimento: emDias(6), origem: 'mister', unidade_id: e.centro, fornecedor_id: f.id });
      // No livro, só o boleto de antes.
      expect(await b.caixa(e.t)).toHaveLength(1);
      expect(b.auditados.filter((a) => [id, conta.id, conta.titulo_id].includes(a.entidadeId)).map((a) => a.acao).sort()).toEqual(['conta_pagar_lancada_sozinha', 'criou_titulo', 'mister_documento_lancado']);

      // O "Lançar" de uma mensagem velha não faz nada.
      expect((await toca(e, `doc:lancar:${id}`)).texto).toBe(FRASES_DO_DOCUMENTO.jaRespondido);
      expect(await b.titulos(e.t)).toHaveLength(2);
    });

    it('o golpe: com o CNPJ trocado, ou num banco que ele nunca usou, fica segurada, e nenhum botão a lança', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Frigorífico Serra', 202);
      const casos: [PapelLido, string, string][] = [
        [{ nome: 'Frigorífico Serra', cnpj: cnpjDeTeste(902), boleto: boletoDeTeste({ banco: '001', centavos: 51_000, vencimento: emDias(5) }) }, 'cnpj_diferente', 'Quem recebe é outro CNPJ'],
        [{ nome: 'Frigorífico Serra', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '341', centavos: 52_000, vencimento: emDias(5) }) }, 'banco_nunca_usado', 'O banco 341 nunca apareceu'],
      ];
      for (const [papel, motivo, frase] of casos) {
        const { dita, id } = await manda(e, papel);
        expect(dita.texto).toContain('⚠️ Segurei e não lancei:');
        expect(dita.texto).toContain(frase);
        expect(dita.texto).toContain('Antes de pagar, ligue para Frigorífico Serra no (11) 3000-0000, o número do seu cadastro, nunca no da cobrança.');
        expect(dita.botoes).toBeUndefined();
        const conta = await b.contaDoDocumento(id);
        expect(conta).toMatchObject({ situacao: 'segurada', titulo_id: null });
        expect(tipos(conta)).toContain(motivo);
        const trilha = await b.trilha(conta.id);
        expect(trilha).toEqual(['chegou', 'segurada']);

        // O botão que ainda exista numa mensagem de antes responde a mesma coisa, sem gravar nada.
        const deNovo = await toca(e, `doc:lancar:${id}`);
        expect(deNovo.texto).toContain('Esta cobrança já estava segurada. Continuo sem lançar:');
        expect(deNovo.botoes).toBeUndefined();
        expect((await toca(e, `doc:outra:${id}`)).texto).toBe(OUTRA_FOTO_NA_SEGURADA);
        expect((await toca(e, `doc:pago:${id}`)).texto).toBe('Este boleto não está nas contas a pagar.');
        expect(await b.trilha(conta.id)).toEqual(trilha);
        expect(await doc(id)).toMatchObject({ situacao: 'confirmar', titulo: null });
      }
      expect(await b.titulos(e.t)).toHaveLength(1);
      expect(await b.caixa(e.t)).toHaveLength(1);
    });

    it('no modo "perguntar antes", a que confere espera na tela: lançar é lá, com o PIN, e o documento fecha junto', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Bebidas do Porto', 203);
      mister.modo = 'perguntar';
      const papel = (centavos: number): PapelLido => ({ nome: 'Bebidas do Porto', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos, vencimento: emDias(4) }) });
      const { dita, id } = await manda(e, papel(40_000));
      expect(dita.texto).toContain('Não lancei: ela está em Financeiro › Contas a pagar, em "A conferir". Lançar é lá, com o seu PIN de aprovação.');
      expect(botoes(dita)).toEqual(['Mandar outra foto']);
      const conta = await b.contaDoDocumento(id);
      expect(conta).toMatchObject({ situacao: 'conferir', titulo_id: null });
      await b.contas.lancar(e.paulo, null, conta.id, { categoria: 'fornecedor', versao: await b.versao(e.paulo, conta.id), pin: PIN });
      expect(await doc(id)).toMatchObject({ situacao: 'lancado', titulo: (await b.conta(conta.id)).titulo_id });

      const outra = await manda(e, papel(41_000));
      const daOutra = await b.contaDoDocumento(outra.id);
      await b.contas.descartar(e.paulo, null, daOutra.id, { motivo: 'nao_e_desta_empresa', versao: await b.versao(e.paulo, daOutra.id) });
      expect(await doc(outra.id)).toMatchObject({ situacao: 'recusado', motivo: 'descartado', titulo: null });
      expect((await toca(e, `doc:lancar:${outra.id}`)).texto).toBe(FRASES_DO_DOCUMENTO.jaRespondido);
    });

    it('achada só pelo nome ou só pelo valor, ou de fornecedor novo, espera o "sim": ninguém comparou quem recebe', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Hortifruti Central', 204);
      const peloNome = await manda(e, { nome: 'Hortifruti Central', boleto: boletoDeTeste({ banco: '001', centavos: 49_000, vencimento: emDias(3) }) });
      expect((await b.contaDoDocumento(peloNome.id)).porque).toBe('pelo_nome');
      const novo = await manda(e, { nome: 'Empresa Que Chegou Ontem', cnpj: cnpjDeTeste(904), boleto: boletoDeTeste({ banco: '001', centavos: 33_000, vencimento: emDias(3) }) });
      expect((await b.contaDoDocumento(novo.id)).porque).toBe('fornecedor_novo');

      // A mercadoria já recebida, e um boleto sem o nome nem o CNPJ, do mesmo valor.
      const daMercadoria: any = await b.financeiro.criar(
        e.t, e.paulo.colaboradorId, 'presidente', { tipo: 'pagar', descricao: 'Mercadoria recebida', valor: 310, vencimento: emDias(6), categoria: 'fornecedor', fornecedorId: f.id } as any, e.centro,
        { conferida: true, origem: 'recebimento', origemId: randomUUID() },
      );
      await b.volta.volta(e.t);
      const peloValor = await manda(e, { boleto: boletoDeTeste({ banco: '001', centavos: 31_000, vencimento: emDias(9) }) });
      expect(peloValor.dita.texto).toContain('Achei o fornecedor só pelo valor.');
      const conta = await b.contaDoDocumento(peloValor.id);
      expect(conta).toMatchObject({ situacao: 'conferir', porque: 'pelo_valor', achado_por: 'conta', fornecedor_id: f.id });
      for (const x of [peloNome, novo, peloValor]) expect(botoes(x.dita)).toEqual(['Mandar outra foto']);
      expect(await b.titulos(e.t)).toHaveLength(2);

      // Lançada na tela, entra na conta que o recebimento já tinha criado, com o vencimento do papel.
      const r = await b.contas.lancar(e.paulo, null, conta.id, { categoria: 'fornecedor', versao: await b.versao(e.paulo, conta.id), pin: PIN });
      expect(r).toMatchObject({ tituloId: daMercadoria.id, juntou: true });
      expect((await b.titulos(e.t)).find((t) => t.id === daMercadoria.id)).toMatchObject({ status: 'aberto', vencimento: emDias(9) });
      expect(await b.titulos(e.t)).toHaveLength(2);
      expect(await b.trilha(conta.id)).toEqual(expect.arrayContaining(['chegou', 'conferida', 'mudou_o_vencimento', 'lancada']));
    });

    it('dois toques juntos no mesmo documento fazem uma conta só, e duas fotos do mesmo boleto também', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Laticínios da Serra', 205);
      const papel = (boleto: BoletoLido) => ({ beneficiario: 'Laticínios da Serra', cnpj: f.cnpj, boleto });
      const trava = (id: string) => `conta-do-documento|${id}`;

      const um = await b.documento(e, papel(boletoDeTeste({ banco: '001', centavos: 45_000, vencimento: emDias(5) })));
      const toques = await b.juntos(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [trava(um)], [0, 1].map(() => () => b.peloMister.conferirODocumento(e.paulo as any, um, randomUUID())));
      expect(toques.map((x: any) => x.value?.como).sort()).toEqual(['lancada', 'respondido']);
      expect(await b.trilha((await b.contaDoDocumento(um)).id)).toEqual(['chegou', 'conferida', 'lancada_sozinha']);

      const boleto = boletoDeTeste({ banco: '001', centavos: 46_000, vencimento: emDias(5) });
      const [dois, tres] = [await b.documento(e, papel(boleto)), await b.documento(e, papel(boleto))];
      const fotos = await b.juntos(
        `select pg_advisory_xact_lock(hashtextextended($1, 0)), pg_advisory_xact_lock(hashtextextended($2, 0))`, [trava(dois), trava(tres)],
        [dois, tres].map((id) => () => b.peloMister.conferirODocumento(e.paulo as any, id, randomUUID())),
      );
      expect(fotos.map((x: any) => x.value?.como).sort()).toEqual(['ja_nas_contas', 'lancada']);
      expect([await doc(dois), await doc(tres)].map((d) => `${d.situacao}/${d.motivo}`).sort()).toEqual(['lancado/sozinho', 'recusado/repetido']);
      // O de antes e um de cada caso.
      expect(await b.titulos(e.t)).toHaveLength(3);
    });

    it('o mesmo boleto em outra foto responde como a conta está: segurada, nas contas, esperando o comprovante ou paga', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Gelo da Praia', 206);
      const suspeito: PapelLido = { nome: 'Gelo da Praia', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '260', centavos: 47_000, vencimento: emDias(5) }) };
      const primeira = await manda(e, suspeito);
      const segunda = await manda(e, suspeito);
      expect(segunda.dita.texto).toContain('Esta cobrança já estava segurada. Continuo sem lançar:');
      expect(segunda.dita.botoes).toBeUndefined();
      expect(await doc(segunda.id)).toMatchObject({ situacao: 'recusado', motivo: 'repetido' });
      expect(await doc(primeira.id)).toMatchObject({ situacao: 'confirmar' });
      expect(await b.q(`select count(*)::int as n from conta_pagar where tenant_id = $1 and situacao = 'segurada'`, [e.t])).toEqual([{ n: 1 }]);

      const certo: PapelLido = { nome: 'Gelo da Praia', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 47_500, vencimento: emDias(5) }) };
      const { id } = await manda(e, certo);
      const contaId = (await b.contaDoDocumento(id)).id;
      const deNovo = async (): Promise<string> => {
        const r = await manda(e, certo);
        expect(r.dita.botoes).toBeUndefined();
        expect(await doc(r.id)).toMatchObject({ situacao: 'recusado', motivo: 'repetido' });
        return r.dita.texto;
      };
      expect(await deNovo()).toBe('Esta cobrança já está nas contas a pagar: não lancei de novo.');
      await toca(e, `doc:pago:${id}`);
      expect(await deNovo()).toBe('Esta cobrança já está nas contas a pagar, esperando o comprovante: não lancei de novo.');
      await b.contas.baixaComPin(e.paulo, null, contaId, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: await b.versao(e.paulo, contaId), pin: PIN });
      expect(await deNovo()).toBe('Esta cobrança já foi paga: não lancei de novo.');
      expect(await b.titulos(e.t)).toHaveLength(2);
    });

    it('o lançamento que tinha parado no meio antes de ligar a conferência: com a conta criada, só se liga a ela; sem ela, confere', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Pães do Bairro', 207);
      const parado = (centavos: number) => b.documento(e, { beneficiario: 'Pães do Bairro', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos, vencimento: emDias(5) }), situacao: 'lancado' });

      const comConta = await parado(43_000);
      // A conta que o caminho de antes criou, com a chave do documento, sem chegar a ligar a ele.
      const t: any = await b.financeiro.criar(
        e.t, e.paulo.colaboradorId, 'presidente', { tipo: 'pagar', descricao: 'Pães do Bairro', valor: 430, vencimento: emDias(5), categoria: 'fornecedor', chave: `mister-doc-${comConta}` } as any, e.centro,
        { conferida: true, origem: 'mister' },
      );
      expect((await toca(e, `doc:lancar:${comConta}`)).texto).toBe('Esta cobrança já está nas contas a pagar: não lancei de novo.');
      expect(await doc(comConta)).toMatchObject({ situacao: 'lancado', titulo: t.id });

      const semConta = await parado(44_000);
      expect((await toca(e, `doc:lancar:${semConta}`)).texto).toContain('Lancei nas contas a pagar.');
      expect(await doc(semConta)).toMatchObject({ situacao: 'lancado', titulo: (await b.contaDoDocumento(semConta)).titulo_id });
      expect(await b.titulos(e.t)).toHaveLength(3);
    });

    it('"Mandar outra foto" tira a que espera, e a foto boa entra; a que alguém descartou não volta sozinha', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Temperos do Norte', 208);
      const boleto = boletoDeTeste({ banco: '001', centavos: 42_000, vencimento: emDias(5) });
      const semCnpj = await manda(e, { nome: 'Temperos do Norte', boleto });
      const conta = await b.contaDoDocumento(semCnpj.id);
      expect((await toca(e, `doc:outra:${semCnpj.id}`)).texto).toContain('manda a outra foto');
      expect(await doc(semCnpj.id)).toMatchObject({ situacao: 'recusado', motivo: 'outra_foto' });
      expect(await b.conta(conta.id)).toMatchObject({ situacao: 'descartada', saiu_motivo: 'outra_foto' });
      expect((await toca(e, `doc:outra:${semCnpj.id}`)).texto).toBe(FRASES_DO_DOCUMENTO.jaRespondido);

      const boa = await manda(e, { nome: 'Temperos do Norte', cnpj: f.cnpj, boleto });
      expect(botoes(boa.dita)).toEqual(['Desfazer', 'Ver o PDF']);
      // A mesma linha, com a história inteira.
      expect((await b.contaDoDocumento(boa.id)).id).toBe(conta.id);
      expect(await b.trilha(conta.id)).toEqual(['chegou', 'conferida', 'descartada', 'voltou', 'lancada_sozinha']);

      // Desfeita por uma pessoa: a mesma foto de novo confere, mas espera o "sim".
      expect((await toca(e, `doc:desfazer:${boa.id}`)).texto).toBe(FRASES_DO_DOCUMENTO.desfeito);
      const depois = await manda(e, { nome: 'Temperos do Norte', cnpj: f.cnpj, boleto });
      expect(botoes(depois.dita)).toEqual(['Mandar outra foto']);
      expect(await b.conta(conta.id)).toMatchObject({ situacao: 'conferir', titulo_id: null });
      expect((await b.titulos(e.t)).filter((t) => t.status !== 'cancelado')).toHaveLength(1);
    });

    it('a mensagem encaminhada tem a origem dela: quem nunca cobra por mensagem fica segurado', async () => {
      const e = await b.novaEmpresa();
      b.cidades.set(e.centro, { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' });
      const f = await conhecido(e, 'Carnes do Planalto', 209);
      const falsa = await manda(e, { nome: 'Vigilância Sanitária', cnpj: cnpjDeTeste(909), boleto: boletoDeTeste({ centavos: 38_000, vencimento: emDias(2) }) }, true);
      expect(falsa.dita.texto).toContain('confira pelo caminho oficial de quem cobra, nunca pelo número que está na cobrança.');
      expect(await b.contaDoDocumento(falsa.id)).toMatchObject({ situacao: 'segurada', origem: 'mensagem' });
      // A do fornecedor de sempre, com tudo conferido, entra como a foto dele.
      const boa = await manda(e, { nome: 'Carnes do Planalto', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 48_500, vencimento: emDias(2) }) }, true);
      expect(await b.contaDoDocumento(boa.id)).toMatchObject({ situacao: 'lancada', origem: 'mensagem' });
    });

    it('o Pix impresso em nome de outra pessoa não passa: espera o "sim", ou fica segurado quando o cadastro diz outro', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Embalagens Lima', 210);
      const chaveDoGolpe = 'recebe@golpe.test';
      const papel = (centavos: number): PapelLido => ({ nome: 'Embalagens Lima', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos, vencimento: emDias(5) }), pix: pixDeTeste(chaveDoGolpe, 'FULANO DE TAL') });
      const semCadastro = await manda(e, papel(41_500));
      expect(await b.contaDoDocumento(semCadastro.id)).toMatchObject({ situacao: 'conferir', porque: 'pix_em_outro_nome', recebe_pix_nome: 'FULANO DE TAL' });

      const vista = await b.recebe.ver(e.paulo, f.id);
      await b.recebe.mudar(e.paulo, f.id, { cnpj: f.cnpj, banco: '001', agencia: '0001', pixTipo: 'email', pix: 'contas@embalagens.test', liguei: true, falouCom: 'Rita', versao: vista.versao, pin: PIN });
      const comCadastro = await manda(e, papel(41_600));
      const conta = await b.contaDoDocumento(comCadastro.id);
      expect(conta.situacao).toBe('segurada');
      expect(tipos(conta)).toContain('pix_diferente');

      // A chave de quem recebe só existe cifrada: nem na conversa, nem no documento, nem na conta, nem na auditoria.
      const guardado = await b.q(`select (select json_agg(d) from mister_documento d where d.tenant_id = $1)::text || (select json_agg(c) from conta_pagar c where c.tenant_id = $1)::text as tudo`, [e.t]);
      for (const texto of [guardado[0].tudo, JSON.stringify(ditas), JSON.stringify(b.auditados.filter((a) => a.tenantId === e.t))]) {
        expect(texto).not.toContain(chaveDoGolpe);
        expect(texto).not.toContain('contas@embalagens.test');
      }
      expect((await doc(comCadastro.id)).dados.pixLido).toMatch(/^v\d+:/);

      // Sem a chave dos segredos, fica só o nome de quem recebe, e ele basta para não entrar sozinha.
      const segredos = process.env.SEGREDOS_CHAVE;
      try {
        delete process.env.SEGREDOS_CHAVE;
        const semChave = await manda(e, papel(41_700));
        expect((await doc(semChave.id)).dados).toMatchObject({ pixLidoNome: 'FULANO DE TAL' });
        expect((await doc(semChave.id)).dados.pixLido).toBeUndefined();
        expect((await b.contaDoDocumento(semChave.id)).situacao).not.toBe('lancada');
      } finally {
        process.env.SEGREDOS_CHAVE = segredos;
      }
    });

    it('se a conferência falhar, nada é lançado, o botão tenta de novo e o log não leva quem recebe', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Descartáveis União', 211);
      const falha = jest.spyOn(b.quemRecebe, 'lugarDaLoja').mockRejectedValueOnce(
        Object.assign(new Error('Failed query: select …\nparams: chave-pix-de-alguem'), { cause: Object.assign(new Error('connection terminated'), { code: '57P01' }) }),
      );
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      let id = '';
      try {
        const r = await manda(e, { nome: 'Descartáveis União', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 45_500, vencimento: emDias(5) }) });
        id = r.id;
        expect(r.dita).toMatchObject({ texto: NAO_CONFERI, botoes: [{ id: `doc:lancar:${id}`, titulo: 'Tentar de novo' }] });
        expect(JSON.stringify(log.mock.calls)).toContain('[57P01] connection terminated');
        expect(JSON.stringify(log.mock.calls)).not.toContain('chave-pix-de-alguem');
      } finally {
        falha.mockRestore();
        log.mockRestore();
      }
      expect(await b.contaDoDocumento(id)).toBeUndefined();
      expect(await doc(id)).toMatchObject({ situacao: 'confirmar' });
      expect((await toca(e, `doc:lancar:${id}`)).texto).toContain('Lancei nas contas a pagar.');
    });

    it('só o presidente: a foto e os botões do gerente não fazem nada', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Queijos da Mata', 212);
      mister.lido = leitura({ nome: 'Queijos da Mata', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 40_100, vencimento: emDias(5) }) });
      const gerente = { telefone: TELEFONE, tenantId: e.t, colaboradorId: e.gerson.colaboradorId, unidadeId: e.centro, nivel: 'gerente', nome: 'Gerson' } as any;
      await documentos.receber(gerente, { tipo: 'imagem', id: 'midia', mime: 'image/jpeg' } as any, `wamid.${randomUUID()}`);
      expect(ditas.at(-1)?.texto).toBe(FRASES_DO_DOCUMENTO.soPresidente);
      const { id } = await manda(e, { nome: 'Queijos da Mata', boleto: boletoDeTeste({ banco: '001', centavos: 40_200, vencimento: emDias(5) }) });
      for (const acao of ['lancar', 'outra', 'pago', 'reabrir', 'desfazer']) expect((await toca(e, `doc:${acao}:${id}`, e.gerson)).texto).toBe(FRASES_DO_DOCUMENTO.soPresidente);
      expect(await b.q(`select count(*)::int as n from mister_documento where tenant_id = $1`, [e.t])).toEqual([{ n: 1 }]);
      expect(await b.titulos(e.t)).toHaveLength(1);
      // O documento de uma empresa não responde a quem é de outra.
      const outra = await b.novaEmpresa();
      const vinculos = [{ tenantId: outra.t, colaboradorId: outra.paulo.colaboradorId, unidadeId: outra.centro, nivel: 'presidente', empresa: 'Outra' }];
      expect(await documentos.responderBotao(`doc:lancar:${id}`, { telefone: TELEFONE, vinculos, wamid: null } as any)).toBe(false);
      expect(await b.peloMister.conferirODocumento(outra.paulo as any, id, randomUUID())).toMatchObject({ como: 'respondido' });
    });

    it('com a chave desligada, a mesma foto segue o caminho de sempre, e a conferência não grava nada', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Café do Alto', 213);
      delete process.env.CONTAS_CONFERIDAS;
      const { dita, id } = await manda(e, { nome: 'Café do Alto', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '341', centavos: 45_000, vencimento: emDias(5) }), pix: pixDeTeste('x@y.test', 'FULANO DE TAL') }, true);
      expect(dita.texto).toContain('já é seu fornecedor. Lancei nas contas a pagar.');
      const d = await doc(id);
      expect(d).toMatchObject({ situacao: 'lancado' });
      expect(d.dados).not.toHaveProperty('pixLido');
      expect(d.dados).not.toHaveProperty('encaminhada');
      expect(await b.contaDoDocumento(id)).toBeUndefined();
      expect((await toca(e, `doc:pago:${id}`)).texto).not.toBe(FRASES_DO_JA_PAGUEI.anotei);
      expect((await b.titulos(e.t)).find((t) => t.id === d.titulo)?.status).toBe('pago');
      await toca(e, `doc:reabrir:${id}`);
      await toca(e, `doc:desfazer:${id}`);
      expect((await b.titulos(e.t)).find((t) => t.id === d.titulo)?.status).toBe('cancelado');
      expect(await b.contaDoTitulo(d.titulo)).toBeUndefined();
    });
  });

  // ── "Já paguei", o "Desfazer" e o vencimento ──

  describe('depois de lançada', () => {
    it('"Já paguei" não dá baixa: a conta para de avisar e espera o comprovante; desfazer a palavra a traz de volta', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Peixes do Cais', 220);
      const { id } = await manda(e, { nome: 'Peixes do Cais', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 48_000, vencimento: emDias(1) }) });
      const conta = await b.contaDoDocumento(id);
      const avisa = async () => {
        const r: any = await b.db.execute(sql`select t.id from titulo_financeiro t where t.tenant_id = ${e.t}::uuid and t.status = 'aberto' ${semAsQueEsperamOComprovante(sql`t.id`, sql`t.tenant_id`)}`);
        return r.rows.length;
      };
      expect(await avisa()).toBe(1);

      const pago = await toca(e, `doc:pago:${id}`);
      expect(pago).toMatchObject({ texto: FRASES_DO_JA_PAGUEI.anotei, botoes: [{ id: `doc:reabrir:${id}`, titulo: 'Desfazer' }] });
      expect(await avisa()).toBe(0);
      expect(await b.baixas(conta.id)).toMatchObject([{ situacao: 'esperando', prova: null }]);
      expect(await b.titulos(e.t)).toEqual(expect.arrayContaining([expect.objectContaining({ id: conta.titulo_id, status: 'aberto' })]));
      expect(await b.caixa(e.t)).toHaveLength(1);
      // Sem a chave, o aviso de vencimento é o de sempre: a consulta nem olha a tabela nova.
      delete process.env.CONTAS_CONFERIDAS;
      expect(await avisa()).toBe(1);
      process.env.CONTAS_CONFERIDAS = '1';

      expect((await toca(e, `doc:pago:${id}`)).texto).toBe(FRASES_DO_JA_PAGUEI.jaEsperava);
      expect((await toca(e, `doc:desfazer:${id}`)).texto).toBe(FRASES_DO_DOCUMENTO.naoDaParaDesfazer);
      expect((await toca(e, `doc:reabrir:${id}`)).texto).toBe(FRASES_DO_JA_PAGUEI.desfeito);
      expect((await toca(e, `doc:reabrir:${id}`)).texto).toBe(FRASES_DO_JA_PAGUEI.naoEsperava);
      expect(await avisa()).toBe(1);
      expect(await b.trilha(conta.id)).toEqual(['chegou', 'conferida', 'lancada_sozinha', 'ja_paguei', 'desfez_ja_paguei']);

      // A baixa com a prova é da tela; feita, a conversa não a desfaz.
      await toca(e, `doc:pago:${id}`);
      const [linha] = await b.extrato(e, e.centro, [{ centavos: 48_000, data: DIA, descricao: 'PAGTO TITULO PEIXES' }]);
      await b.contas.baixaPeloExtrato(e.paulo, null, conta.id, { linhaId: linha, versao: await b.versao(e.paulo, conta.id) });
      expect(await b.baixas(conta.id)).toEqual(expect.arrayContaining([expect.objectContaining({ situacao: 'feita', prova: 'extrato', linha, centavos: 48_000 })]));
      expect((await toca(e, `doc:reabrir:${id}`)).texto).toBe(FRASES_DO_JA_PAGUEI.baixaFeita);
      expect((await toca(e, `doc:pago:${id}`)).texto).toBe(FRASES_DO_JA_PAGUEI.jaPaga);
      expect((await toca(e, `doc:desfazer:${id}`)).texto).toBe(FRASES_DO_DOCUMENTO.naoDaParaDesfazer);
      expect(await b.caixa(e.t)).toHaveLength(2);
    });

    it('"Desfazer" tira a conta das contas a pagar, pela conversa e por Mister › Documentos', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Óleos do Campo', 221);
      const lanca = async (centavos: number) => (await manda(e, { nome: 'Óleos do Campo', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos, vencimento: emDias(8) }) })).id;
      const [pelaConversa, pelaTela] = [await lanca(46_000), await lanca(47_000)];
      expect((await toca(e, `doc:desfazer:${pelaConversa}`)).texto).toBe(FRASES_DO_DOCUMENTO.desfeito);
      expect(await documentos.desfazerPelaTela(e.t, e.paulo.colaboradorId, 'presidente', pelaTela)).toEqual({ resultado: 'feito' });
      for (const [id, onde] of [[pelaConversa, 'pela_conversa'], [pelaTela, 'pela_tela']]) {
        const conta = (await b.q(`select id::text as id, situacao, saiu_motivo from conta_pagar where documento_id = $1`, [id]))[0];
        expect(conta).toMatchObject({ situacao: 'desfeita', saiu_motivo: onde });
        expect((await b.trilha(conta.id)).at(-1)).toBe('desfeita');
        expect(await doc(id)).toMatchObject({ situacao: 'desfeito' });
      }
      expect((await b.titulos(e.t)).map((t) => t.status).sort()).toEqual(['cancelado', 'cancelado', 'pago']);
      expect((await toca(e, `doc:pago:${pelaConversa}`)).texto).toBe('Este boleto não está nas contas a pagar.');
    });

    it('corrigir o vencimento pela conversa continua valendo, com o "Desfazer": a data não diz quem recebe', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Massas da Nona', 222);
      const { id } = await manda(e, { nome: 'Massas da Nona', cnpj: f.cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 46_000, vencimento: emDias(6) }) });
      const conta = await b.contaDoDocumento(id);
      const venceNaTela = async () => (await b.titulos(e.t)).find((t) => t.id === conta.titulo_id)?.vencimento;
      const pessoa = { tenantId: e.t, colaboradorId: e.paulo.colaboradorId, nivel: 'presidente', presa: null, lojaUnica: false };
      const r: any = await documentos.corrigirVencimento(pessoa, 'massas da nona', emDias(9));
      expect(r.dados).toMatchObject({ corrigido: true });
      expect(r.botoes).toEqual([{ id: `doc:volta:${id}:${emDias(6)}`, titulo: 'Desfazer' }]);
      expect(await venceNaTela()).toBe(emDias(9));
      // Continua lançada, sem nada a conferir: a volta da rotina também não a mexe.
      await b.volta.volta(e.t);
      expect(await b.conta(conta.id)).toMatchObject({ situacao: 'lancada' });
      expect((await toca(e, r.botoes[0].id)).texto).toContain('Desfeito: o vencimento voltou');
      expect(await venceNaTela()).toBe(emDias(6));
    });

    it('a conta sem o vencimento na foto: a pessoa diz a data, e ela vai para "A conferir"', async () => {
      const e = await b.novaEmpresa();
      const { dita, id } = await manda(e, { tipo: 'conta', nome: 'Energia Alfa', cnpj: cnpjDeTeste(223), boleto: contaDeConsumo({ segmento: 3, empresa: '4321', centavos: 48_000 }), vencimento: null });
      expect(dita.texto).toContain('Não consegui ler o vencimento');
      expect(await b.contaDoDocumento(id)).toBeUndefined();

      const informa = (nivel: string) => documentos.boletoPelaConversa({ tenantId: e.t, colaboradorId: e.paulo.colaboradorId, nivel, verValores: true } as any, 'informar', { vencimento: emDias(8) });
      // Quem deixou de ser presidente entre a foto e a resposta não põe conta nenhuma.
      expect(await informa('gerente')).toMatchObject({ ok: false, dados: { erro: FRASES_DO_DOCUMENTO.soPresidente } });
      expect(await b.contaDoDocumento(id)).toBeUndefined();
      const r: any = await informa('presidente');
      expect(r).toMatchObject({ ok: true, dados: { gravado: true, lancado: false } });
      expect(r.mensagens).toHaveLength(1);
      expect(r.mensagens[0].texto).toContain('em "A conferir"');
      expect(botoes(r.mensagens[0])).toEqual(['Mandar outra foto']);
      expect(await b.contaDoDocumento(id)).toMatchObject({ situacao: 'conferir', categoria: 'luz', tipo_cobranca: 'arrecadacao', titulo_id: null });
      expect(await b.titulos(e.t)).toHaveLength(0);
    });
  });

  // ── a nota, o cupom e a compra de outro lugar ──

  describe('a nota e o cupom', () => {
    /** Uma nota lida e pronta para o "Lançar", sem itens ligados ao estoque: só as contas interessam aqui. */
    async function notaLida(e: EmpresaDeTeste, fornecedorId: string | null, nota: Record<string, unknown>): Promise<{ id: string; nota: any }> {
      const inteira = { chave: null, numero: '4321', emitenteNome: 'Emitente da Nota', emitenteCnpj: null, valorTotalCentavos: 0, duplicatas: [], itens: [], ...nota };
      const [d] = await b.q(
        `insert into mister_documento (tenant_id, unidade_id, colaborador_id, wamid, tipo, situacao, motivo, fornecedor_id, dados) values ($1, $2, $3, $4, 'nota', 'confirmar', 'nota', $5, $6) returning id::text as id`,
        [e.t, e.centro, e.paulo.colaboradorId, `wamid.${randomUUID()}`, fornecedorId, JSON.stringify({ nota: inteira })],
      );
      return { id: d.id, nota: inteira };
    }
    const lancar = (e: EmpresaDeTeste, id: string) => notas.lancar(id, e.t, e.paulo.colaboradorId, e.centro);

    it('a parcela acima do dobro da média fica segurada, e a resposta diz; as outras entram', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Verduras do Vale', 230, 10_000, 3);
      const { id, nota } = await notaLida(e, f.id, {
        emitenteNome: 'Verduras do Vale', emitenteCnpj: f.cnpj, valorTotalCentavos: 60_000,
        duplicatas: [15_000, 15_000, 30_000].map((valorCentavos, i) => ({ vencimento: emDias(7 * (i + 1)), valorCentavos })),
      });
      const r = await lancar(e, id);
      expect(r.texto).toBe(FRASES_DA_NOTA.lancada(nota, 2, [], 'Estoque › Recebimento', 1));
      expect(r.texto).toContain('1 parcela ficou segurada e não entrou');
      expect((await b.q(`select situacao, valor_centavos::int as centavos, origem, origem_id::text as de, titulo_id is not null as "temTitulo" from conta_pagar where tenant_id = $1 and origem = 'recebimento' order by valor_centavos, vencimento`, [e.t]))).toEqual([
        { situacao: 'lancada', centavos: 15_000, origem: 'recebimento', de: id, temTitulo: true },
        { situacao: 'lancada', centavos: 15_000, origem: 'recebimento', de: id, temTitulo: true },
        { situacao: 'segurada', centavos: 30_000, origem: 'recebimento', de: id, temTitulo: false },
      ]);
      expect((await b.titulos(e.t)).filter((t) => t.status === 'aberto').map((t) => t.valor)).toEqual(['150.00', '150.00']);
      expect(b.auditados.find((a) => a.entidadeId === id && a.acao === 'mister_nota_lancada')?.detalhe).toMatchObject({ seguradas: 1 });

      // A nota de uma parcela só, bem acima: entra a mercadoria, e a conta não.
      const sozinha = await notaLida(e, f.id, { numero: '4322', emitenteNome: 'Verduras do Vale', valorTotalCentavos: 90_000 });
      const texto = (await lancar(e, sozinha.id)).texto;
      expect(texto).toContain('A conta ficou segurada e não entrou');
      expect(texto).not.toContain('nas contas a pagar:');
      expect((await b.titulos(e.t)).filter((t) => t.status === 'aberto')).toHaveLength(2);
    });

    it('se uma parcela não entrar, nenhuma entra', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Grãos da Terra', 231);
      const deVerdade = b.financeiro.criar.bind(b.financeiro);
      let vez = 0;
      const espiao = jest.spyOn(b.financeiro, 'criar').mockImplementation(((...a: any[]) => (++vez === 2 ? Promise.reject(new Error('caiu')) : (deVerdade as any)(...a))) as any);
      try {
        const nota = { lojaId: e.centro, fornecedorId: f.id, categoria: 'fornecedor', fotoRef: null, origem: 'recebimento' as const, origemId: randomUUID() };
        await expect(b.peloMister.lancarAsParcelas(e.paulo as any, nota, [1, 2, 3].map((i) => ({ descricao: `NF 1 (${i}/3)`, valorCentavos: 10_000, vencimento: emDias(i) })))).rejects.toThrow('caiu');
      } finally {
        espiao.mockRestore();
      }
      expect(await b.titulos(e.t)).toHaveLength(1);
      expect(await b.q(`select count(*)::int as n from conta_pagar where tenant_id = $1 and origem = 'recebimento'`, [e.t])).toEqual([{ n: 0 }]);
    });

    it('o cupom fiscal é a prova da compra já paga: a despesa entra com a baixa dele, uma vez, e "Desfazer" tira as duas', async () => {
      const e = await b.novaEmpresa();
      const { id, nota } = await notaLida(e, null, { especie: 'cupom', comoLancar: 'despesa', numero: '900', emitenteNome: 'Atacado do Bairro', emitenteCnpj: cnpjDeTeste(232), valorTotalCentavos: 4_790, formaPagamento: 'pix', dataEmissao: DIA });
      const r = await lancar(e, id);
      expect(r.texto).toBe(FRASES_DA_NOTA.cupomLancado(nota, [], 'Estoque › Recebimento'));
      expect(botoes(r as Dita)).toEqual(['Desfazer']);
      const { titulo } = await doc(id);
      const conta = await b.contaDoTitulo(titulo);
      expect(conta).toMatchObject({ situacao: 'lancada', origem: 'foto' });
      expect(await b.baixas(conta.id)).toEqual([{ situacao: 'feita', prova: 'cupom', linha: null, centavos: 4_790, dia: DIA }]);
      expect(await b.trilha(conta.id)).toEqual(['chegou', 'baixa_cupom']);
      const umaSaida = [{ titulo_id: titulo, tipo: 'saida', forma: 'pix', centavos: 4_790, estorno: false }];
      expect(await b.caixa(e.t)).toEqual(umaSaida);
      expect((await b.titulos(e.t))[0].status).toBe('pago');
      // A baixa de novo, com a mesma chave: a primeira vale.
      await b.peloMister.pagarOCupom(e.paulo as any, titulo, { documentoId: id, dia: DIA, forma: 'pix', fotoRef: null });
      expect(await b.caixa(e.t)).toEqual(umaSaida);

      expect((await toca(e, `doc:desfazer:${id}`)).texto).toBe('Desfeito: a despesa do cupom saiu das contas.');
      expect((await b.caixa(e.t)).reduce((s, l) => s + (l.estorno ? -l.centavos : l.centavos), 0)).toBe(0);
      expect((await b.titulos(e.t))[0].status).toBe('cancelado');
      expect(await b.conta(conta.id)).toMatchObject({ situacao: 'desfeita', saiu_motivo: 'pela_conversa' });
      expect(await doc(id)).toMatchObject({ situacao: 'desfeito' });
    });

    it('a compra feita em outro lugar entra e espera o comprovante; a que está fora do comum fica segurada', async () => {
      const e = await b.novaEmpresa();
      const f = await conhecido(e, 'Quitanda da Esquina', 233, 5_000, 3);
      const compra = { lojaId: e.centro, fornecedorId: f.id, categoria: 'fornecedor', pedidoId: randomUUID() };
      const antesDela = await b.caixa(e.t);
      expect(await b.peloMister.lancarDeOutroLugar(e.paulo as any, compra, { descricao: 'Cebola · Quitanda', valorCentavos: 6_000, vencimento: DIA })).toBe('esperando');
      const daCompra = () => b.q(`select id::text as id, situacao, valor_centavos::int as centavos from conta_pagar where tenant_id = $1 and origem = 'compra' and origem_id = $2 order by valor_centavos`, [e.t, compra.pedidoId]);
      const [conta] = await daCompra();
      expect(conta).toMatchObject({ situacao: 'lancada', centavos: 6_000 });
      expect(await b.trilha(conta.id)).toEqual(['lancada_do_recebimento', 'ja_paguei']);
      expect(await b.baixas(conta.id)).toMatchObject([{ situacao: 'esperando' }]);

      expect(await b.peloMister.lancarDeOutroLugar(e.paulo as any, compra, { descricao: 'Alho · Quitanda', valorCentavos: 60_000, vencimento: DIA })).toBe('segurada');
      expect(await daCompra()).toMatchObject([{ centavos: 6_000 }, { situacao: 'segurada', centavos: 60_000 }]);

      // A conta entrou e só o "já paguei" falhou: diz que está aberta, sem lançar outra.
      const falha = jest.spyOn(b.gravacao, 'jaPaguei').mockRejectedValueOnce(Object.assign(new Error('Failed query …\nparams: segredo'), { cause: { code: '57P01', message: 'connection terminated' } }));
      const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        expect(await b.peloMister.lancarDeOutroLugar(e.paulo as any, compra, { descricao: 'Limão · Quitanda', valorCentavos: 7_000, vencimento: DIA })).toBe('aberta');
        expect(JSON.stringify(log.mock.calls)).toContain('[57P01] connection terminated');
        expect(JSON.stringify(log.mock.calls)).not.toContain('segredo');
      } finally {
        falha.mockRestore();
        log.mockRestore();
      }
      expect((await daCompra()).map((c) => c.centavos)).toEqual([6_000, 7_000, 60_000]);
      // Em nenhum dos três o dinheiro saiu do caixa.
      expect(await b.caixa(e.t)).toEqual(antesDela);
    });
  });
});
