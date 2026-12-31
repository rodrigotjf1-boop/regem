import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { cifrar } from '../../common/cifra-segredo';
import { abrirOsContratos, HOJE, insere, type LojaDosContratos } from '../contratos-da-loja/a-loja-dos-contratos.teste-spec';
import { ContratosPeloMisterService } from '../contratos-da-loja/contratos-pelo-mister.service';
import { TEXTOS_DO_RECADO_DO_CONTRATO as T } from './mister-contratos';
import { FERRAMENTA_DO_RECADO_DO_CONTRATO, FERRAMENTA_DOS_CONTRATOS } from './mister-contratos-ferramentas';
import { MisterContratosService } from './mister-contratos.service';
import type { AreaDaProva, Dita, Passo } from './mister-da-saude.teste-spec';
import { diz, MisterDoFiscal } from './mister-do-fiscal.teste-spec';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS CONTRATOS E OS RECADOS NA CONVERSA COM O MISTER (CX5), com o banco de verdade, da mensagem que chega à que sai: a entrada, o agente, as propostas, o PIN
// e o envio das compras são os serviços de verdade; de mentira, o WhatsApp do Mister, a IA e a rede. Roda dentro de `contratos-da-loja-pg.spec.ts`. O que não
// pode falhar: um recado sai uma vez só, com "enviar" e o número de quem viu a mensagem; o gerente não recebe o que é do presidente, nem na conversa.

const PIN = '482913';
const DO_AMBIENTE = { COMPRAS_PRONTAS: '1', RESEND_API_KEY: 're_de_mentira', SEGREDOS_CHAVE: Buffer.alloc(32, 9).toString('base64'), JWT_SECRET: 'segredo-de-teste-dos-contratos', APP_URL: 'https://app.exemplo' };
const FORA_DAQUI = ['MISTER_PERGUNTAS_DESLIGADAS', 'MISTER_AVISOS_LIGADOS', 'MISTER_PIN_FALADO', 'CAIXA_90_DIAS'];
const semNbsp = (s: string): string => s.replace(/\u00a0/g, ' ');
const textos = (l: readonly Dita[]): string[] => l.map((d) => semNbsp(d.texto));

const le = (qualContrato = ''): Passo => ({ usa: FERRAMENTA_DOS_CONTRATOS, com: { qualContrato, loja: '' } });
const pede = (qualRecado: string, deQualContrato = '', com: Record<string, unknown> = {}): Passo => ({ usa: FERRAMENTA_DO_RECADO_DO_CONTRATO, com: { qualRecado, deQualContrato, loja: '', ...com } });
const PRONTA = diz('A mensagem está pronta: confira logo abaixo.');

class MisterDosContratos extends MisterDoFiscal {
  constructor(private readonly loja: LojaDosContratos) {
    // A conversa de prova só usa da loja o banco, a trilha e a empresa: o `guardar` de lá guarda papel da fiscalização, e o daqui, contrato.
    super(loja as any);
  }
  protected override daArea(): AreaDaProva {
    return { prontos: [[ContratosPeloMisterService, this.loja.naConversa]], doMister: [MisterContratosService], situacoes: async () => [] };
  }
  /** A página compara o prazo com o relógio do Regem, que aqui está parado noutro dia, e a gravação, com o do banco: vale o mais tarde dos dois. */
  digitaOPin = async (d: Dita, pin: string): Promise<Dita[]> => {
    const codigo = d.link?.url.split('/m/')[1];
    if (!codigo) throw new Error(`sem o link do PIN: ${d.texto}`);
    await this.loja.q(`update mister_proposta set vence_em = greatest(now(), $2::timestamptz) + interval '20 minutes' where tenant_id = $1 and situacao = 'proposta' and vence_em > now()`, [this.loja.T, new Date()]);
    return this.dizendo([], () => this.um(MisterPropostasService).autorizarPeloLink(codigo, pin));
  };
}

export function provaDaConversaDosContratos(url: () => string): void {
  describe('os contratos na conversa com o Mister', () => {
    let l: LojaDosContratos;
    let mister: MisterDosContratos;
    let deAntes: string[] = [];
    const antes: Record<string, string | undefined> = {};
    beforeAll(async () => {
      for (const k of [...Object.keys(DO_AMBIENTE), ...FORA_DAQUI]) antes[k] = process.env[k];
      for (const k of FORA_DAQUI) delete process.env[k];
      Object.assign(process.env, DO_AMBIENTE);
      l = await abrirOsContratos(url());
      const hash = await bcrypt.hash(PIN, 4);
      for (const u of [l.sergio, l.sonia, l.paulo]) {
        await l.q(`update colaborador set email = $2 where id = $1`, [u.colaboradorId, `${randomUUID().slice(0, 8)}@loja.test`]);
        await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: u.colaboradorId, pin_hash: hash, frase: cifrar('pão na chapa') });
      }
      mister = new MisterDosContratos(l);
      await mister.montar();
    });
    beforeEach(async () => {
      l.rede.saidas = [];
      l.rede.noEmail = async () => l.rede.aceito();
      jest.spyOn(global, 'fetch').mockImplementation(l.rede.fetch as any);
      await mister.limparAConversa();
      deAntes = (await l.q(`select id from compra_envio where tenant_id = $1`, [l.T])).map((x: any) => x.id);
      for (const [u, nome] of [[l.sergio, 'Sérgio'], [l.sonia, 'Sônia'], [l.paulo, 'Paulo'], [l.vizinha, 'vizinha']] as const) await mister.ligar(u, nome);
    });
    afterEach(async () => {
      jest.restoreAllMocks();
      jest.setSystemTime(HOJE);
      await l.limpar();
    });
    afterAll(async () => {
      await mister?.desmontar();
      await l?.fechar();
      for (const [k, v] of Object.entries(antes))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });

    const empresa = async (nome: string, conhecida = false): Promise<string> => {
      const f = await insere(l.pool, 'fornecedor', { tenant_id: l.T, nome, email: `${randomUUID().slice(0, 8)}@empresa.test` });
      if (conhecida) await insere(l.pool, 'compra_lista', { tenant_id: l.T, nome: 'Pedido antigo', fornecedor_id: f.id, status: 'recebida' });
      return f.id;
    };
    const queda = (id: string, dia: string): Promise<any> => l.rota('anotarQueda', l.paulo, { id, body: { id: randomUUID(), dia, das: '19:10', ate: '20:05' } });
    /** O aluguel com o boleto conferido, que veio a mais. */
    const comBoleto = async (fornecedorId?: string): Promise<string> => {
      const { id } = await l.aluguel({ acabaEm: '2031-10-31', ...(fornecedorId ? { fornecedorId } : {}) });
      await l.rota('reajuste', l.sergio, {
        id, body: { versao: 1, id: randomUUID(), mes: '2027-01', baseCentavos: 1_100_000, veioCentavos: 1_240_000, indice: 'IGP-M', indiceCentesimos: 626, indiceMes: '2026-12', fonte: 'Site da FGV', certoCentavos: 1_168_860 },
      });
      return id;
    };
    const frase = (d: Dita): string => {
      const [, dita] = /digite \*(enviar \d+)\*\.$/.exec(d.texto) ?? [];
      if (!dita) throw new Error(`sem a frase de mandar: ${d.texto}`);
      return dita;
    };
    const oQueLeu = (): string => semNbsp(JSON.stringify(mister.oQueAIaLeu()));
    const mandados = (): Promise<any[]> => l.q(`select situacao from compra_envio where tenant_id = $1 and not id = any($2::uuid[])`, [l.T, deAntes]);

    it('o que cada um lê: o presidente, tudo; o gerente, só o da loja dele, sem valor e sem saber se há aluguel; a outra empresa, nada daqui', async () => {
      await comBoleto();
      await l.internet();
      await mister.escreve(l.sergio, 'o aluguel veio certo?', le('aluguel'), diz('Veio a mais.'));
      const doPresidente = oQueLeu();
      for (const t of ['R$ 12.400,00', 'R$ 11.688,60', 'R$ 711,40', 'IGP-M', 'Site da FGV', 'Imobiliária Vila Nova']) expect(doPresidente).toContain(t);

      for (const passo of [le(), le('aluguel'), le('aluguel da Loja Norte'), le('internet')]) {
        await mister.escreve(l.paulo, 'me fala dos contratos', passo, diz('É isto.'));
        expect(oQueLeu()).not.toMatch(/R\$|Vila Nova|12\.400|189,90|IGP-M/);
      }
      await mister.escreve(l.paulo, 'até quando vai o aluguel?', le('aluguel'), diz('Isso fica com o presidente.'));
      expect(oQueLeu()).toContain('ficam com o presidente');
      await mister.escreve(l.vizinha, 'como estão os contratos?', le(), diz('Nada guardado.'));
      expect(oQueLeu()).not.toMatch(/Vila Nova|Provedor Exemplo|Loja Norte/);
      // Perguntar não prepara recado nem deixa proposta.
      expect(await mister.propostas()).toEqual([]);
      expect(l.rede.saidas).toEqual([]);
    });

    it('do pedido ao envio com o PIN: a mensagem inteira, a frase digitada, o PIN errado, o certo, e uma vez só', async () => {
      const id = await comBoleto(await empresa('Imobiliária Vila Nova'));
      const [resposta, mensagem, ...mais] = await mister.escreve(l.sergio, 'escreve para a imobiliária sobre o boleto', pede('boleto', 'aluguel'), PRONTA);
      expect([textos([resposta])[0], mais]).toEqual([expect.stringMatching(/^A mensagem está pronta/), []]);
      const texto = semNbsp(mensagem.texto);
      expect(texto).toMatch(/^\*Recado nº \d+: escrever sobre o boleto\*\nAluguel da Loja Norte\n\nVai para Imobiliária Vila Nova, por e-mail, em \S+@empresa\.test\.\n\n/);
      expect(texto).toContain('O aluguel de janeiro da Loja Norte veio em R$ 12.400,00.');
      expect(texto).toMatch(/O PIN entra porque Imobiliária Vila Nova é contato novo\.\n\nPara mandar, digite \*enviar \d+\*\.$/);
      expect(mensagem.botoes ?? []).toEqual([]);
      // À IA vai só que está pronta: nem o texto, nem o endereço, nem o que digitar.
      expect(oQueLeu()).not.toMatch(/12\.400|@empresa|enviar \d/);
      expect(l.rede.saidas).toEqual([]);

      // "Pode mandar" não manda: vai à IA, que mostra de novo.
      const manda = frase(mensagem);
      const [, outraVez] = await mister.escreve(l.sergio, 'pode mandar', pede('boleto', 'aluguel'), PRONTA);
      expect([frase(outraVez), await mandados()]).toEqual([manda, []]);

      const [pedido, ...resto] = await mister.escreve(l.sergio, manda);
      expect([semNbsp(pedido.texto), pedido.link?.url, resto]).toEqual([expect.stringMatching(/^Vou fazer:\nMandar o recado nº \d+: escrever sobre o boleto\.\n• Aluguel da Loja Norte\n[^]*O PIN entra porque/), expect.stringContaining('https://app.exemplo/m/'), []]);
      expect(textos(await mister.escreve(l.sergio, manda))).toEqual([expect.stringMatching(/^Falta só o seu PIN/)]);
      expect(await mister.digitaOPin(pedido, '111222')).toEqual([]);
      expect(l.rede.saidas).toEqual([]);

      const feito = textos(await mister.digitaOPin(pedido, PIN));
      expect(feito[feito.length - 1]).toMatch(/^✅ Feito às \d\d:\d\d\. Mandado para Imobiliária Vila Nova, por e-mail\. Se não responderem, eu lembro daqui a 3 dias úteis\./);
      expect(l.rede.saidas).toMatchObject([{ por: 'email', assunto: 'O boleto do aluguel de janeiro' }]);
      expect((await l.abrir(id)).historia[0]).toMatchObject({ frase: 'Mandou: a pergunta sobre o boleto', quem: 'Sérgio Lima' });

      // O PIN de novo, a frase de novo e o pedido de novo: nada sai outra vez.
      await mister.digitaOPin(pedido, PIN).catch(() => []);
      expect(textos(await mister.escreve(l.sergio, manda))).toEqual([expect.stringMatching(/^Este recado já saiu/)]);
      await mister.escreve(l.sergio, 'manda de novo para a imobiliária', pede('boleto', 'aluguel'), diz('Já foi.'));
      expect(mister.oQueAIaLeu().erro).toMatch(/^Este recado já saiu/);
      expect(l.rede.saidas).toHaveLength(1);
      expect(await mandados()).toEqual([{ situacao: 'mandado' }]);
      // O valor e o endereço não vão à trilha.
      expect(semNbsp(JSON.stringify(await l.q(`select acao, detalhe from audit_log where tenant_id = $1`, [l.T])))).not.toMatch(/12\.400|1240000|@empresa/);
    });

    it('o gerente manda o das quedas da loja dele, sem PIN no contato conhecido; mudou no meio, ele vê de novo antes', async () => {
      const { id } = await l.internet({ fornecedorId: await empresa('Provedor Exemplo', true) });
      await queda(id, '2027-01-16');
      const [, mensagem] = await mister.escreve(l.paulo, 'pede o desconto da internet', pede('quedas'), PRONTA);
      expect(mensagem.texto).toContain('dia 16, das 19:10 às 20:05');
      expect(semNbsp(mensagem.texto)).not.toMatch(/R\$|189,90|PIN/);
      const manda = frase(mensagem);

      await queda(id, '2027-01-23');
      const [denovo, ...nada] = await mister.escreve(l.paulo, manda);
      expect([denovo.texto.startsWith(T.mudou), denovo.texto.includes('dia 23, das 19:10'), nada]).toEqual([true, true, []]);
      expect(l.rede.saidas).toEqual([]);

      const [mandando, feito] = textos(await mister.escreve(l.paulo, frase(denovo)));
      expect([mandando, feito]).toEqual([T.mandando, expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Mandado para Provedor Exemplo, por e-mail\. Confira o desconto na próxima conta\./)]);
      expect(l.rede.saidas).toHaveLength(1);
      expect(l.rede.saidas[0].texto).toContain('dia 23, das 19:10');
      expect((await l.abrir(id, l.paulo)).historia[0]).toMatchObject({ quem: 'Paulo Reis' });
    });

    it('o que é do presidente o gerente não prepara nem manda, e o número que uma pessoa viu não serve a outra', async () => {
      await comBoleto(await empresa('Imobiliária Vila Nova', true));
      for (const qual of ['boleto', 'perguntas', 'cancelar', 'compra']) {
        await mister.escreve(l.paulo, 'escreve para eles', pede(qual), diz('Isso é com o presidente.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/presidente/);
      }
      const [, mensagem] = await mister.escreve(l.sergio, 'escreve sobre o boleto', pede('boleto'), PRONTA);
      const manda = frase(mensagem);
      // A frase de quem não viu a mensagem é uma pergunta como outra: vai à IA, e nada sai.
      for (const u of [l.sonia, l.paulo, l.vizinha]) expect(textos(await mister.escreve(u, manda, diz('Não achei este recado.')))).toEqual([expect.stringMatching(/^Não achei este recado/)]);
      expect(textos(await mister.escreve(l.sergio, 'enviar 99999', diz('Não achei este recado.')))).toEqual([expect.stringMatching(/^Não achei/)]);
      expect(await mandados()).toEqual([]);
      const [, feito] = textos(await mister.escreve(l.sergio, manda));
      expect(feito).toMatch(/^✅ Feito/);
      expect(l.rede.saidas).toHaveLength(1);
    });

    it('o contato é o do cadastro: trocado no meio, ela confere de novo, e o contato novo pede o PIN', async () => {
      const fornecedor = await empresa('Imobiliária Vila Nova', true);
      await comBoleto(fornecedor);
      const [, mensagem] = await mister.escreve(l.sergio, 'escreve sobre o boleto', pede('boleto'), PRONTA);
      await l.q(`update fornecedor set email = 'outro@empresa.test' where id = $1`, [fornecedor]);
      const [denovo] = await mister.escreve(l.sergio, frase(mensagem));
      expect(denovo.texto.startsWith(T.mudou)).toBe(true);
      expect(denovo.texto).toContain('outro@empresa.test');
      expect(l.rede.saidas).toEqual([]);
    });

    it('vários números de uma vez não vão, e na conversa da tela a frase vale igual', async () => {
      await comBoleto(await empresa('Imobiliária Vila Nova', true));
      const { id } = await l.internet({ fornecedorId: await empresa('Provedor Exemplo', true) });
      await queda(id, '2027-01-16');
      const [, a] = await mister.escreve(l.sergio, 'o boleto', pede('boleto'), PRONTA);
      const [, b] = await mister.escreve(l.sergio, 'e as quedas', pede('quedas'), PRONTA);
      const [x, y] = [a, b].map((d) => frase(d).split(' ')[1]);
      expect(textos(await mister.escreve(l.sergio, `enviar ${x} e ${y}`))).toEqual([T.umDeCadaVez]);
      expect(l.rede.saidas).toEqual([]);

      const naTela = await mister.naTela(l.sergio, `enviar ${y}`);
      expect(semNbsp((naTela ?? []).join('\n'))).toMatch(/Feito às \d\d:\d\d\. Mandado para Provedor Exemplo/);
      expect(l.rede.saidas).toHaveLength(1);
    });

    it('sem a empresa no cadastro, o texto vai para copiar; com a área desligada, nada responde e nada sai', async () => {
      await comBoleto();
      const [, texto, ...mais] = await mister.escreve(l.sergio, 'escreve sobre o boleto', pede('boleto'), diz('O texto vai logo abaixo, para você copiar.'));
      expect(semNbsp(texto.texto)).toMatch(/O aluguel de janeiro da Loja Norte veio em R\$ 12\.400,00\./);
      expect(texto.texto).not.toMatch(/enviar \d/);
      expect([mais, mister.oQueAIaLeu().porQueNaoMando]).toEqual([[], expect.stringContaining('Cadastros › Fornecedores')]);
      expect(await mister.propostas()).toEqual([]);

      const { id } = await l.internet({ fornecedorId: await empresa('Provedor Exemplo', true) });
      await queda(id, '2027-01-16');
      const [, mensagem] = await mister.escreve(l.sergio, 'as quedas', pede('quedas'), PRONTA);
      await l.desligada(async () => {
        await mister.escreve(l.sergio, 'e os contratos?', le(), diz('Ainda não.'));
        expect(mister.oQueAIaLeu().erro).toBe(T.indisponivelAqui);
        expect(textos(await mister.escreve(l.sergio, frase(mensagem), diz('Não achei este recado.')))).toEqual([expect.stringMatching(/^Não achei/)]);
      });
      expect(l.rede.saidas).toEqual([]);
    });

    it('a compra que o caixa sugere para outro dia: o texto do caixa, uma vez por data', async () => {
      process.env.CAIXA_90_DIAS = '1';
      l.caixaDosDias.compra = {
        nome: 'Carnes do Vale', fornecedorId: await empresa('Carnes do Vale', true), lojaId: l.CENTRO, chave: `costume:${randomUUID()}:2027-02-04`, para: '2027-02-09',
        texto: 'Bom dia. Dá para entregar na terça, 09/02, em vez da quinta? O pedido é o mesmo.',
      } as any;
      try {
        const [, mensagem] = await mister.escreve(l.sergio, 'pede para o Carnes do Vale entregar depois', pede('compra', 'carnes do vale'), PRONTA);
        expect(mensagem.texto).toContain('Dá para entregar na terça, 09/02, em vez da quinta?');
        const feito = textos(await mister.escreve(l.sergio, frase(mensagem)));
        expect(feito[1]).toMatch(/^✅ Feito às \d\d:\d\d\. Mandado para Carnes do Vale, por e-mail\. Quando o fornecedor disser que sim, mude a data no caixa\./);
        expect(l.rede.saidas).toHaveLength(1);
        // Preparado e o caixa mudou antes da frase: nada sai.
        await mister.escreve(l.sergio, 'pede de novo', pede('compra'), diz('Já foi.'));
        expect(mister.oQueAIaLeu().erro).toMatch(/^Este recado já saiu/);
      } finally {
        l.caixaDosDias.compra = null;
        delete process.env.CAIXA_90_DIAS;
      }
    });
  });
}
