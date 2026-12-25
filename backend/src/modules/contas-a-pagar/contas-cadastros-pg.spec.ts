import { randomUUID } from 'node:crypto';
import type { BoletoLido } from '../../common/boleto';
import { cnpjComMascara } from '../../common/cnpj';
import { somarDias } from '../../common/data';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import {
  boletoDeTeste, cnpjDeTeste, contaDeConsumo, DIA, emDias, montarContas, PIN, PIN_DO_GERENTE, PIN_ERRADO, pixDeTeste, URL_PG, type ContasDeTeste, type EmpresaDeTeste,
} from './contas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS TRÊS CADASTROS DE CONTAS A PAGAR contra o Postgres — como cada fornecedor recebe (CB-7), "Quem cobra de verdade" (CB-14) e as contas de
// todo mês (CB-8): quem muda, com que PIN, o que fica escrito e o que cada um muda na conferência. A conta do banco e a chave Pix não
// aparecem em claro em lugar nenhum. Sem TEST_PG_URL fica pulada. Dados inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — contas-cadastros-pg.spec PULADO');
jest.setTimeout(180_000);

const FONE = '(11) 3000-0000';
const OUTRO_FONE = '(11) 3000-0001';
const CONTA = '0012345-6';
const CHAVE = 'financeiro@frigorifico.test';
const fim = (p: Promise<any>): Promise<string> => p.then((r) => String(r?.situacao ?? 'ok'), (x) => String(x?.response?.code ?? x));
const tipos = (conta: any): string[] => conta.motivos.map((m: any) => m.tipo);

descrever('Contas a pagar — os cadastros que a conferência usa (Postgres)', () => {
  let b: ContasDeTeste;
  let segredos: string | undefined;
  beforeAll(async () => {
    b = montarContas('cadastros');
    await b.subir();
    segredos = process.env.SEGREDOS_CHAVE;
  });
  afterAll(() => b?.descer());
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    process.env.CONTAS_CONFERIDAS = '1';
    process.env.SEGREDOS_CHAVE = segredos;
  });

  const foto = async (e: EmpresaDeTeste, o: { nome: string | null; cnpj?: string | null; boleto?: BoletoLido | null; centavos?: number; vencimento?: string; tipo?: 'boleto' | 'conta'; dados?: Record<string, unknown>; lojaId?: string }) => {
    const documento = await b.documento(e, { tipo: o.tipo, beneficiario: o.nome, cnpj: o.cnpj, boleto: o.boleto, centavos: o.centavos, vencimento: o.vencimento, dados: o.dados, lojaId: o.lojaId });
    const resposta = await b.peloMister.conferirODocumento(e.paulo, documento, randomUUID());
    return { documento, resposta, conta: await b.contaDoDocumento(documento) };
  };
  /** Tudo o que a frente grava desta empresa, em texto: nenhum número inteiro de conta ou de Pix pode estar aqui. */
  const tudoGravado = async (t: string): Promise<string> =>
    JSON.stringify(await Promise.all(['fornecedor_recebe', 'fornecedor_recebe_historico', 'conta_pagar', 'conta_pagar_evento', 'conta_pagar_baixa', 'audit_log', 'fornecedor'].map((tabela) => b.q(`select * from ${tabela} where tenant_id = $1`, [t]))));

  // ── como o fornecedor recebe ──

  describe('"Como ele recebe"', () => {
    const cadastro = async (e: EmpresaDeTeste, n: number) => {
      const cnpj = cnpjDeTeste(n);
      const id = await b.fornecedor(e, { nome: 'Frigorífico Sul', cnpj, telefone: FONE, email: 'vendas@frigorifico.test' });
      return { id, cnpj };
    };
    const corpoDe = (cnpj: string, versao: string) => ({ cnpj, banco: '001', agencia: '1234', conta: CONTA, pixTipo: 'email', pix: CHAVE, liguei: true, falouCom: 'Marina, do financeiro', versao, pin: PIN });

    it('só o presidente muda, com o PIN, a marca e com quem falou; a conta e a chave ficam cifradas e nunca aparecem inteiras', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 1);
      const antes = await b.recebe.ver(e.paulo, id);
      expect(antes).toMatchObject({
        nome: 'Frigorífico Sul', contato: { telefone: FONE, email: 'vendas@frigorifico.test' }, recebe: { cnpj: cnpjComMascara(cnpj), conta: null, pix: null, bancosDosBoletos: null }, mudouSemPin: [], acoes: ['mudar', 'contato'],
      });
      const corpo = corpoDe(cnpj, antes.versao);

      expect(await fim(b.recebe.mudar(e.gerson, id, { ...corpo, pin: PIN_DO_GERENTE }))).toBe('SO_PRESIDENTE');
      const recusas: [Record<string, unknown>, string][] = [
        [{ liguei: false }, 'CORPO_INVALIDO'], [{ falouCom: 'a' }, 'CORPO_INVALIDO'], [{ aMais: 1 }, 'CORPO_INVALIDO'], [{ cnpj: '99.999.999/9999-99' }, 'CORPO_INVALIDO'], [{ conta: '12' + '3'.repeat(15) }, 'CORPO_INVALIDO'],
        [{ banco: '' }, 'FALTA_O_BANCO'], [{ pixTipo: '' }, 'FALTA_O_TIPO_DO_PIX'], [{ pixTipo: 'telefone' }, 'PIX_NAO_E_DO_TIPO'], [{ pix: undefined }, 'FALTA_A_CHAVE'], [{ cnpj: '', pixTipo: 'cnpj', pix: undefined }, 'FALTA_O_CNPJ'],
        [{ versao: '1.1' }, 'FORNECEDOR_MUDOU'], [{ pin: PIN_ERRADO }, 'PIN_ERRADO'],
      ];
      for (const [falta, code] of recusas) expect([falta, await fim(b.recebe.mudar(e.paulo, id, { ...corpo, ...falta }))]).toEqual([falta, code]);
      expect((await b.recebe.ver(e.paulo, id)).recebe.conta).toBeNull();

      const feito: any = await b.recebe.mudar(e.paulo, id, corpo);
      expect(feito).toMatchObject({ voltaram: 0, recebe: { cnpj: cnpjComMascara(cnpj), conta: 'Banco 001 · agência 1234 · conta terminada em 45-6', pix: 'O e-mail f***@frigorifico.test' } });
      expect(feito.formulario).toMatchObject({ banco: '001', agencia: '1234', conta: 'terminada em 45-6', pixTipo: 'email', pix: 'f***@frigorifico.test', marca: `Liguei para o fornecedor no ${FONE}, e ele confirmou a mudança` });
      expect(feito.oQueMudou[0]).toMatchObject({ quem: 'você, com o PIN', texto: expect.stringContaining(`falou com Marina, do financeiro no ${FONE}`) });
      // O reenvio do mesmo pedido não muda de novo nem gasta o PIN.
      expect(await b.recebe.mudar(e.paulo, id, { ...corpo, pin: PIN_ERRADO })).toMatchObject({ repetido: true, voltaram: 0 });
      expect(await b.q(`select 1 from fornecedor_recebe_historico where fornecedor_id = $1`, [id])).toHaveLength(1);

      // No banco: cifrado, e o banco recusa o texto em claro.
      const [linha] = await b.q(`select conta, pix, conta_mascara, pix_mascara, confirmado_por::text as por from fornecedor_recebe where fornecedor_id = $1`, [id]);
      expect(linha).toMatchObject({ conta: expect.stringMatching(/^v\d+:/), pix: expect.stringMatching(/^v\d+:/), conta_mascara: 'terminada em 45-6', pix_mascara: 'f***@frigorifico.test', por: e.paulo.colaboradorId });
      await expect(b.q(`update fornecedor_recebe set conta = $2 where fornecedor_id = $1`, [id, CONTA])).rejects.toMatchObject({ code: '23514' });
      await expect(b.q(`update fornecedor_recebe set pix = $2 where fornecedor_id = $1`, [id, CHAVE])).rejects.toMatchObject({ code: '23514' });
      // A trilha não se reescreve.
      await expect(b.q(`update fornecedor_recebe_historico set falou_com = 'outro' where fornecedor_id = $1`, [id])).rejects.toThrow('a trilha não muda');
      const tudo = await tudoGravado(e.t);
      for (const claro of ['12345-6', '0012345', CHAVE]) expect(tudo).not.toContain(claro);
      expect(b.auditados.filter((a) => a.tenantId === e.t && a.acao === 'fornecedor_recebe_mudou')).toEqual([expect.objectContaining({ detalhe: { campos: ['banco', 'agencia', 'conta', 'pix'], contasParaConferir: 0 } })]);

      // O gerente vê que está cadastrada, sem os números, sem a trilha e sem o formulário.
      const doGerente = await b.recebe.ver(e.gerson, id);
      expect(doGerente).toMatchObject({ recebe: { cnpj: cnpjComMascara(cnpj), conta: 'Cadastrada', pix: 'Cadastrada', contaDeAntes: null }, oQueMudou: [], formulario: null, acoes: ['contato', 'avisar_presidente'] });
      expect(semSorteio(doGerente)).not.toMatch(/45-6|f\*\*\*@/);
      // Outra empresa não o acha.
      const outra = await b.novaEmpresa();
      expect(await fim(b.recebe.ver(outra.paulo, id))).toBe('FORNECEDOR_NAO_ENCONTRADO');
      expect(await fim(b.recebe.mudar(outra.paulo, id, { ...corpo, versao: feito.versao }))).toBe('FORNECEDOR_NAO_ENCONTRADO');
    });

    it('mudou o banco: as contas abertas comparadas com o de antes voltam, já comparadas com o de agora, menos a que espera o comprovante', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 2);
      await b.recebe.mudar(e.paulo, id, corpoDe(cnpj, (await b.recebe.ver(e.paulo, id)).versao));
      const boleto = (banco: string, centavos: number) => boletoDeTeste({ banco, centavos, vencimento: emDias(5) });
      // O banco posto com o PIN já é dele: a foto entra sozinha.
      const aberta = await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boleto('001', 10_000) });
      const paguei = await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boleto('001', 20_000) });
      expect([aberta.resposta.como, paguei.resposta.como]).toEqual(['lancada', 'lancada']);
      await b.contas.jaPaguei(e.paulo, null, paguei.conta.id, { versao: await b.versao(e.paulo, paguei.conta.id) });

      const r: any = await b.recebe.mudar(e.paulo, id, { ...corpoDe(cnpj, (await b.recebe.ver(e.paulo, id)).versao), banco: '341', agencia: '4321', conta: '9988776-5' });
      expect(r).toMatchObject({ voltaram: 1, recebe: { conta: 'Banco 341 · agência 4321 · conta terminada em 76-5', contaDeAntes: 'Antes: banco 001, conta terminada em 45-6' } });
      const voltou = await b.conta(aberta.conta.id);
      expect(voltou).toMatchObject({ situacao: 'conferir', porque: 'cadastro_mudou', motivos: [], titulo_id: aberta.conta.titulo_id });
      // A tabela "Quem recebe" já é a do cadastro novo, e não a de quando ela entrou.
      expect(voltou.comparacao).toContainEqual({ oQue: 'banco', naCobranca: '001', comoDeveSer: '341 (do cadastro)', confere: 'outro' });
      expect((await b.trilha(aberta.conta.id)).at(-1)).toBe('conferida');
      expect((await b.conta(paguei.conta.id)).situacao).toBe('lancada');
      // É boleto de antes da troca: pede uma olhada, e o PIN devolve às contas a mesma, sem criar outra.
      const versao = await b.versao(e.paulo, aberta.conta.id);
      expect(await fim(b.contas.lancar(e.paulo, null, aberta.conta.id, { categoria: 'fornecedor', versao, pin: PIN }))).toBe('vencelogo');
      expect(await b.conta(aberta.conta.id)).toMatchObject({ situacao: 'lancada', titulo_id: aberta.conta.titulo_id });
      expect(await b.titulos(e.t)).toHaveLength(2);
      // O boleto do banco novo passa; o do banco de antes pede uma olhada; o de um banco que não é dele fica segurado.
      expect((await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boleto('341', 11_000) })).resposta.como).toBe('lancada');
      expect((await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boleto('001', 12_000) })).conta).toMatchObject({ situacao: 'conferir', porque: 'banco_de_antes', motivos: [] });
      const deOutro = await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boleto('237', 13_000) });
      expect(tipos(deOutro.conta)).toEqual(['banco_nunca_usado']);
      expect(deOutro.resposta.texto).toContain('O banco 237 não é o do cadastro de Frigorífico Sul, que é o 341.');
    });

    it('mudou o CNPJ: a conta aberta no CNPJ de antes não confere mais e fica segurada na hora, com o título que já tinha', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 10);
      await b.pagou(e, id, { banco: '001', centavos: 30_000 });
      const aberta = await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 28_000, vencimento: emDias(5) }) });
      expect(aberta.resposta.como).toBe('lancada');
      const { versao } = await b.recebe.ver(e.paulo, id);
      expect(await b.recebe.mudar(e.paulo, id, { cnpj: cnpjDeTeste(11), banco: '', agencia: '', pixTipo: '', liguei: true, falouCom: 'Marina', versao, pin: PIN })).toMatchObject({ voltaram: 1 });
      const voltou = await b.conta(aberta.conta.id);
      expect(voltou).toMatchObject({ situacao: 'segurada', porque: null, titulo_id: aberta.conta.titulo_id });
      expect(tipos(voltou)).toEqual(['cnpj_diferente']);
      expect((await b.trilha(aberta.conta.id)).slice(-2)).toEqual(['conferida', 'segurada']);
      expect(b.auditados.filter((a) => a.tenantId === e.t && a.acao === 'conta_pagar_segurada')).toEqual([expect.objectContaining({ entidadeId: aberta.conta.id, detalhe: { motivos: ['cnpj_diferente'] } })]);
      // Segurada, ela não pede para ser paga; e a que já foi paga não volta.
      expect(((await b.leitura.primeiro(e.paulo, null)) as any).contas).toEqual([]);
      expect((await b.titulos(e.t)).map((t) => t.status).sort()).toEqual(['aberto', 'pago']);
    });

    it('o que mudou no cadastro sem o PIN não vale: aparece como diferença, e o boleto com o CNPJ novo fica segurado', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 3);
      await b.pagou(e, id, { banco: '001', centavos: 30_000 });
      await b.volta.volta(e.t); // o fornecedor cadastrado depois ganha o retrato dele: é o que vale até alguém mudar com o PIN
      const novo = cnpjDeTeste(4);
      // O computador da loja grava no cadastro de sempre (na nuvem, a porta dele já recusa).
      await b.q(`update fornecedor set cnpj = $2, telefone = $3 where id = $1`, [id, novo, OUTRO_FONE]);
      const vista = await b.recebe.ver(e.paulo, id);
      expect(vista).toMatchObject({ contato: { telefone: FONE }, recebe: { cnpj: cnpjComMascara(cnpj) } });
      expect(vista.mudouSemPin.map((m) => m.campo)).toEqual(['cnpj', 'telefone']);
      expect(vista.mudouSemPin[1].texto).toContain('Não ligue nesse número');
      const doNovo = await foto(e, { nome: 'Frigorífico Sul', cnpj: novo, boleto: boletoDeTeste({ centavos: 30_000, vencimento: emDias(5) }) });
      expect(doNovo.resposta.como).toBe('segurada');
      expect(tipos(doNovo.conta)).toEqual(['cnpj_diferente']);
      expect(doNovo.resposta.texto).toContain(FONE);
      expect(doNovo.resposta.texto).not.toContain(OUTRO_FONE);
      // A gaveta do fornecedor leva o presidente até a cobrança segurada, na loja em uso; ao gerente, não.
      const [aqui, naPraia, doGerente] = [await b.recebe.ver(e.paulo, id), await b.recebe.ver(e.paulo, id, e.praia), await b.recebe.ver(e.gerson, id, e.centro)];
      expect([vista.segurada, aqui.segurada, naPraia.segurada, doGerente.segurada]).toEqual([null, doNovo.conta.id, null, null]);
      // Confirmado com o PIN, passa a valer.
      await b.recebe.mudar(e.paulo, id, { cnpj: novo, banco: '', agencia: '', pixTipo: '', liguei: true, falouCom: 'Marina', versao: vista.versao, pin: PIN });
      expect((await b.recebe.ver(e.paulo, id)).mudouSemPin.map((m) => m.campo)).toEqual(['telefone']);
      expect((await foto(e, { nome: 'Frigorífico Sul', cnpj: novo, boleto: boletoDeTeste({ centavos: 31_000, vencimento: emDias(5) }) })).resposta.como).toBe('lancada');
    });

    it('o telefone e o e-mail: o gerente também muda, com o PIN dele, e é nesse número que se confirma', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 5);
      const versao = (await b.recebe.ver(e.gerson, id)).versao;
      const corpo = { telefone: OUTRO_FONE, email: '', versao, pin: PIN_DO_GERENTE };
      expect(await fim(b.recebe.mudarContato(e.gerson, id, { ...corpo, pin: PIN_ERRADO }))).toBe('PIN_ERRADO');
      expect(await fim(b.recebe.mudarContato(e.gerson, id, { ...corpo, telefone: '123' }))).toBe('CORPO_INVALIDO');
      expect(await fim(b.recebe.mudarContato(e.gerson, id, { ...corpo, cnpj: cnpjDeTeste(6) }))).toBe('CORPO_INVALIDO');
      expect(await b.recebe.mudarContato(e.gerson, id, corpo)).toMatchObject({ contato: { telefone: OUTRO_FONE, email: null } });
      expect(await b.recebe.mudarContato(e.gerson, id, { ...corpo, pin: PIN_ERRADO })).toMatchObject({ repetido: true });
      expect((await b.q(`select telefone, email from fornecedor where id = $1`, [id]))[0]).toEqual({ telefone: OUTRO_FONE, email: null });
      const segurada = await foto(e, { nome: 'Frigorífico Sul', cnpj: cnpjDeTeste(7), boleto: boletoDeTeste({ centavos: 8_000, vencimento: emDias(5) }) });
      expect(segurada.resposta.texto).toContain(OUTRO_FONE);
      expect((await b.recebe.ver(e.paulo, id)).oQueMudou[0]).toMatchObject({ quem: 'Gerson, gerente, com o PIN', texto: expect.stringContaining(OUTRO_FONE) });
      expect((await b.recebe.ver(e.paulo, id)).recebe.cnpj).toBe(cnpjComMascara(cnpj));
    });

    it('que PIN a tela pede: a frase secreta de quem já criou, e o aviso para quem ainda não criou', async () => {
      const e = await b.novaEmpresa();
      expect(await b.recebe.paginaDoPin(e.gerson)).toEqual({ tipo: 'aprovacao', frase: 'frase de teste' });
      expect(await b.recebe.paginaDoPin(e.pia)).toEqual({ tipo: 'criar', frase: null });
      delete process.env.CONTAS_CONFERIDAS;
      expect(await fim(Promise.resolve().then(() => b.recebe.paginaDoPin(e.paulo)))).toBe('CONTAS_DESLIGADAS');
    });

    it('sem a chave dos segredos nada é guardado; o CNPJ e o banco sozinhos não precisam dela', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 8);
      const { versao } = await b.recebe.ver(e.paulo, id);
      delete process.env.SEGREDOS_CHAVE;
      expect(await fim(b.recebe.mudar(e.paulo, id, corpoDe(cnpj, versao)))).toBe('SEM_CHAVE_DOS_SEGREDOS');
      expect(await b.q(`select 1 from fornecedor_recebe where fornecedor_id = $1 and confirmado_em is not null`, [id])).toHaveLength(0);
      expect(await b.recebe.mudar(e.paulo, id, { ...corpoDe(cnpj, versao), agencia: '', conta: undefined, pixTipo: 'cnpj', pix: undefined })).toMatchObject({ recebe: { conta: 'Banco 001', pix: 'O CNPJ' } });
    });

    it('o Pix diferente do cadastro segura, e a chave da cobrança só aparece mascarada', async () => {
      const e = await b.novaEmpresa();
      const { id, cnpj } = await cadastro(e, 9);
      await b.recebe.mudar(e.paulo, id, corpoDe(cnpj, (await b.recebe.ver(e.paulo, id)).versao));
      const doGolpe = 'cobranca.nova@outro.test';
      const r = await foto(e, { tipo: 'conta', nome: 'Frigorífico Sul', cnpj, centavos: 15_000, vencimento: emDias(5), dados: { pix: pixDeTeste(doGolpe, 'FRIGORIFICO SUL') } });
      expect(r.resposta.como).toBe('segurada');
      expect(tipos(r.conta)).toContain('pix_diferente');
      expect(r.resposta.texto).not.toContain(doGolpe);
      expect(JSON.stringify(await b.leitura.ver(e.paulo, null, r.conta.id))).not.toContain(doGolpe);
      expect(r.conta.recebe_pix).toMatch(/^v\d+:/);
      // No documento do Mister o texto do papel já ficava, como hoje; nas tabelas desta frente, não.
      expect(await tudoGravado(e.t)).not.toContain(doGolpe);
      // O Pix do cadastro confere, e mesmo assim pede o PIN: o que entra sozinho é só o boleto (D-AG-62).
      const certo = await foto(e, { tipo: 'conta', nome: 'Frigorífico Sul', cnpj, centavos: 15_500, vencimento: emDias(5), dados: { pix: pixDeTeste(CHAVE, 'FRIGORIFICO SUL') } });
      expect(certo.resposta.como).toBe('conferir');
    });
  });

  // ── quem cobra de verdade ──

  describe('"Quem cobra de verdade"', () => {
    const corpo = { nome: 'Associação do Bairro', banco: '341', canal: 'boleto_papel', nunca: 'nunca cobra por Pix nem por mensagem', comoSabe: 'Liguei na sede', pin: PIN };

    it('as linhas da DMS vêm com a fonte e ninguém da loja as muda; a linha da loja nasce e muda com o PIN do presidente', async () => {
      const [e, outra] = [await b.novaEmpresa(), await b.novaEmpresa()];
      const daDms = (await b.quemCobra.listar(e.paulo)).linhas;
      expect(daDms.map((l) => l.nome)).toEqual(expect.arrayContaining(['Ecad', 'Vigilância Sanitária do Rio', 'Prefeitura de São Paulo, TFE', 'Prefeitura de São Paulo, TFA']));
      expect(daDms).toHaveLength(4);
      for (const l of daDms) expect(l).toMatchObject({ daDms: true, versao: null, formulario: null, deOnde: expect.stringMatching(/^Conferida em \d{2}\/\d{2}\/\d{4}$/), fontes: [expect.anything(), ...l.fontes.slice(1)] });

      for (const porta of [b.quemCobra.listar(e.gerson), b.quemCobra.incluir(e.gerson, { ...corpo, pin: PIN_DO_GERENTE }), b.quemCobra.mudar(e.gerson, daDms[0].id, { ...corpo, versao: '1.0', pin: PIN_DO_GERENTE })]) expect(await fim(porta)).toBe('SO_PRESIDENTE');
      expect(await fim(b.quemCobra.mudar(e.paulo, daDms[0].id, { ...corpo, versao: '1.0' }))).toBe('LINHA_DA_DMS');
      expect(await fim(b.quemCobra.incluir(e.paulo, { ...corpo, pin: PIN_ERRADO }))).toBe('PIN_ERRADO');
      expect(await fim(b.quemCobra.incluir(e.paulo, { ...corpo, nome: 'ab' }))).toBe('CORPO_INVALIDO');

      const { id } = await b.quemCobra.incluir(e.paulo, corpo);
      const minha = async () => (await b.quemCobra.listar(e.paulo)).linhas.find((l) => l.id === id)!;
      expect(await minha()).toMatchObject({
        daDms: false, comoCobra: 'Boleto em papel, do banco 341 (Itaú). Nunca cobra por Pix nem por mensagem.', seguraSeVierPor: ['mensagem', 'Pix'], deOnde: expect.stringMatching(/^Por você, em \d{2}\/\d{2}\/\d{4}: "Liguei na sede"$/),
      });
      // O mesmo pedido outra vez; o mesmo nome com outro conteúdo, ou de outra pessoa.
      expect(await b.quemCobra.incluir(e.paulo, { ...corpo, pin: PIN_ERRADO })).toEqual({ ok: true, id, repetido: true });
      expect(await b.quemCobra.incluir(e.paulo, { ...corpo, nome: 'associação do bairro', banco: '001' }).catch((x) => x.response)).toMatchObject({ code: 'JA_TEM', details: { id } });
      expect(await fim(b.quemCobra.incluir(e.pedro, corpo))).toBe('JA_TEM');

      const { versao } = await minha();
      // Sem o banco no corpo, a linha deixa de dizer qual é.
      const mudanca = { ...corpo, banco: undefined, canal: 'boleto_email', versao: versao as string };
      expect(await fim(b.quemCobra.mudar(outra.paulo, id, mudanca))).toBe('LINHA_NAO_ENCONTRADA');
      expect(await b.quemCobra.mudar(e.paulo, id, mudanca)).toEqual({ ok: true, id });
      expect(await b.quemCobra.mudar(e.paulo, id, { ...mudanca, pin: PIN_ERRADO })).toEqual({ ok: true, id, repetido: true });
      expect(await fim(b.quemCobra.mudar(e.pedro, id, { ...mudanca, banco: '237' }))).toBe('LINHA_MUDOU');
      expect(await minha()).toMatchObject({ comoCobra: 'Boleto por e-mail. Nunca cobra por Pix nem por mensagem.' });
      expect(b.auditados.filter((a) => a.tenantId === e.t && String(a.acao).startsWith('quem_cobra_')).map((a) => [a.acao, a.detalhe.campos ?? null])).toEqual([['quem_cobra_incluida', null], ['quem_cobra_mudou', ['banco', 'canal']]]);
      expect((await b.quemCobra.listar(outra.paulo)).linhas).toHaveLength(4);
      // As linhas da DMS seguem como entraram.
      expect((await b.quemCobra.listar(e.paulo)).linhas.filter((l) => l.daDms)).toEqual(daDms);
    });

    it('a cobrança que vem por onde ele nunca cobra fica segurada; a linha de uma empresa não vale para outra', async () => {
      const [e, outra] = [await b.novaEmpresa(), await b.novaEmpresa()];
      await b.quemCobra.incluir(e.paulo, corpo);
      const pix = { tipo: 'conta' as const, nome: 'Associação do Bairro', centavos: 9_000, vencimento: emDias(5), dados: { pix: pixDeTeste('caixa@bairro.test', 'ASSOCIACAO DO BAIRRO') } };
      const aqui = await foto(e, pix);
      expect(aqui.resposta.como).toBe('segurada');
      expect(tipos(aqui.conta)).toContain('outro_canal');
      expect((await foto(outra, pix)).resposta.como).toBe('conferir');
    });

    it('a linha da DMS vale na cidade dela: a mensagem em nome da Vigilância Sanitária fica segurada no Rio', async () => {
      const e = await b.novaEmpresa();
      b.cidades.set(e.centro, { uf: 'RJ', codigoMunicipio: 3304557, municipio: 'Rio de Janeiro' });
      b.cidades.set(e.praia, { uf: 'RJ', codigoMunicipio: 3303302, municipio: 'Niterói' });
      const mensagem = (lojaId: string) => foto(e, { nome: 'Vigilância Sanitária', cnpj: cnpjDeTeste(20), boleto: boletoDeTeste({ centavos: 38_000, vencimento: emDias(2) }), lojaId, dados: { encaminhada: true } });
      const noRio = await mensagem(e.centro);
      expect(noRio.resposta.como).toBe('segurada');
      expect(tipos(noRio.conta)).toContain('nunca_por_aqui');
      expect(noRio.conta.origem).toBe('mensagem');
      expect(noRio.resposta.texto).toContain('caminho oficial');
      expect((await mensagem(e.praia)).resposta.como).toBe('conferir');
      // O boleto do Ecad fora do Bradesco fica segurado em qualquer cidade.
      const ecad = await foto(e, { nome: 'Ecad', boleto: boletoDeTeste({ banco: '001', centavos: 21_000, vencimento: emDias(4) }), lojaId: e.praia });
      expect(tipos(ecad.conta)).toEqual(['banco_de_quem_cobra']);
    });
  });

  // ── as contas de todo mês ──

  describe('as contas de todo mês', () => {
    /** Como se a conferência já valesse há `n` dias nesta empresa. */
    const valeHa = async (e: EmpresaDeTeste, n: number) => {
      await b.q(`update conta_pagar_ajuste set ligada_em = now() - make_interval(days => $2::int) where tenant_id = $1`, [e.t, n]);
      await b.q(`update conta_todo_mes set criado_em = now() - make_interval(days => $2::int) where tenant_id = $1`, [e.t, n]);
    };
    const diaDoMes = (data: string) => Number(data.slice(8, 10));

    it('luz, água, gás e internet já nascem em cada loja; incluir, mudar o dia e "Não vem mais"', async () => {
      const e = await b.novaEmpresa();
      const lista = await b.deTodoMes.listar(e.paulo, null);
      expect(lista.contas.map((c) => `${c.nome} · ${c.loja}`)).toEqual(['Luz', 'Água', 'Gás', 'Internet'].flatMap((n) => [`${n} · Centro`, `${n} · Praia`]));
      expect(lista.contas.every((c) => c.corta && c.deFabrica && c.dia === null && c.quando === 'Ainda não sei: aprendo com as contas que chegarem')).toBe(true);
      expect(await fim(b.deTodoMes.listar(e.gerson, e.centro))).toBe('SO_PRESIDENTE');
      expect(await fim(b.deTodoMes.incluir(e.paulo, null, { nome: 'Dedetização', corta: false }))).toBe('ESCOLHA_A_LOJA');

      const nova = await b.deTodoMes.incluir(e.paulo, null, { nome: 'Dedetização', corta: false, lojaId: e.centro, dia: 10 });
      expect(await b.deTodoMes.incluir(e.paulo, null, { nome: 'dedetizacao', corta: false, lojaId: e.centro, dia: 10 })).toEqual({ ok: true, id: nova.id, repetido: true });
      expect(await b.deTodoMes.incluir(e.paulo, null, { nome: 'Dedetização', corta: true, lojaId: e.centro, dia: 12 })).toEqual({ ok: true, id: nova.id, jaEstava: true });
      const dela = async () => (await b.deTodoMes.listar(e.paulo, e.centro)).contas.find((c) => c.id === nova.id);
      expect(await dela()).toMatchObject({ dia: 12, quando: 'Dia 12', corta: true, deFabrica: false });

      // O gerente diz "não vem mais" das contas da loja dele, e de mais nenhuma.
      const aluguel = await b.deTodoMes.incluir(e.paulo, null, { nome: 'Aluguel', corta: false, lojaId: e.centro, dia: 5 });
      const luzDaPraia = lista.contas.find((c) => c.nome === 'Luz' && c.loja === 'Praia')!.id;
      for (const alheia of [aluguel.id, luzDaPraia, randomUUID()]) expect(await fim(b.deTodoMes.naoVemMais(e.gerson, e.centro, alheia))).toBe('CONTA_NAO_ENCONTRADA');
      expect(await b.deTodoMes.naoVemMais(e.gerson, e.centro, nova.id)).toEqual({ ok: true, id: nova.id });
      expect(await b.deTodoMes.naoVemMais(e.gerson, e.centro, nova.id)).toEqual({ ok: true, id: nova.id, repetido: true });
      expect(await dela()).toBeUndefined();
      // Incluída de novo, é a mesma linha.
      expect(await b.deTodoMes.incluir(e.paulo, null, { nome: 'Dedetização', corta: true, lojaId: e.centro })).toEqual({ ok: true, id: nova.id });
      expect((await dela())?.quando).toMatch(/^Ainda não sei/);
      const outra = await b.novaEmpresa();
      expect(await fim(b.deTodoMes.naoVemMais(outra.paulo, null, nova.id))).toBe('CONTA_NAO_ENCONTRADA');
    });

    it('a que não chegou aparece 3 dias depois do dia dela, e some quando chega', async () => {
      const e = await b.novaEmpresa();
      const incluir = (nome: string, atraso: number) => b.deTodoMes.incluir(e.paulo, null, { nome, corta: true, lojaId: e.centro, dia: diaDoMes(emDias(-atraso)) });
      const luz = await incluir('Luz', 5);
      await incluir('Água', 2);
      // Ligada hoje: nada é cobrado de antes.
      expect(await b.leitura.naoChegaram(e.paulo, null)).toEqual({ contas: [] });
      // Há 10 dias: o ciclo do mês passado é de antes, e não se cobra.
      await valeHa(e, 10);
      const dia = diaDoMes(emDias(-5));
      const faltaALuz = { id: luz.id, lojaId: e.centro, titulo: 'Luz · Centro', texto: `costuma chegar até o dia ${dia} · já são 5 dias`, dias: 5, nome: 'Luz', categoria: 'luz' };
      expect(await b.leitura.naoChegaram(e.paulo, null)).toEqual({ contas: [faltaALuz] });
      expect(await b.leitura.naoChegaram(e.gerson, e.centro)).toEqual({ contas: [faltaALuz] });
      expect(await b.leitura.naoChegaram(e.greta, e.praia)).toEqual({ contas: [] });

      // A conta chega pela foto: o código diz que é de energia, e ela é a de todo mês desta loja.
      const chegou = await foto(e, { tipo: 'conta', nome: 'Energia Alfa', cnpj: cnpjDeTeste(30), boleto: contaDeConsumo({ segmento: 3, empresa: '4321', centavos: 48_000 }), vencimento: emDias(8) });
      expect(chegou.resposta.como).toBe('conferir');
      expect(chegou.conta).toMatchObject({ categoria: 'luz', todo_mes_id: luz.id, tipo_cobranca: 'arrecadacao' });
      expect(await b.leitura.naoChegaram(e.paulo, null)).toEqual({ contas: [] });
      // Lançada com o PIN, o Regem guarda de quem ela é: a próxima com outro código de empresa, e sem o CNPJ, fica segurada.
      await b.contas.lancar(e.paulo, null, chegou.conta.id, { categoria: 'luz', versao: await b.versao(e.paulo, chegou.conta.id), pin: PIN });
      expect((await b.deTodoMes.listar(e.paulo, e.centro)).contas.find((c) => c.id === luz.id)?.empresa).toBe('Energia Alfa');
      const comOutroCodigo = (cnpj: string | null, centavos: number) => foto(e, { tipo: 'conta', nome: 'Energia Alfa', cnpj, boleto: contaDeConsumo({ segmento: 3, empresa: '9876', centavos }), vencimento: emDias(8) });
      const semCnpj = await comOutroCodigo(null, 48_500);
      expect(semCnpj.resposta.como).toBe('segurada');
      expect(tipos(semCnpj.conta)).toContain('codigo_diferente');
      // Com o CNPJ igual dos dois lados é ele que diz de quem é a conta: o código diferente aparece na tabela, sem segurar.
      const comCnpj = await comOutroCodigo(cnpjDeTeste(30), 48_700);
      expect(comCnpj.resposta.como).toBe('conferir');
      expect(comCnpj.conta.comparacao).toContainEqual(expect.objectContaining({ oQue: 'codigo', confere: 'outro' }));
    });

    it('o dia se aprende com as contas que chegaram, e a que se repete sozinha não é esperada', async () => {
      const e = await b.novaEmpresa();
      await valeHa(e, 100);
      // Dois meses diferentes, seja qual for o dia de hoje: o dia só se aprende com uma chegada por mês.
      const mesAntesDe = (data: string) => somarDias(`${data.slice(0, 7)}-01`, -1).slice(0, 7);
      const passado = mesAntesDe(DIA);
      const chegadas = [`${passado}-10`, `${mesAntesDe(`${passado}-01`)}-14`];
      for (const [i, data] of chegadas.entries()) {
        const { id } = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 480 + i, vencimento: data, descricao: 'Conta de luz', categoria: 'luz' });
        await b.q(`update conta_pagar set mandada_em = ($2::date + time '12:00') at time zone 'America/Sao_Paulo' where id = $1`, [id, data]);
      }
      const doCentro = async (nome: string) => (await b.deTodoMes.listar(e.paulo, e.centro)).contas.find((c) => c.nome === nome);
      // O dia mais tarde das duas: melhor esperar do que perguntar antes.
      expect((await doCentro('Luz'))?.quando).toBe('Dia 14');
      await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 99.9, vencimento: emDias(3), descricao: 'Conta de internet', categoria: 'internet', recorrencia: 'mensal' });
      expect((await doCentro('Internet'))?.quando).toBe('Lançada à mão, repete todo mês');
    });
  });
});
