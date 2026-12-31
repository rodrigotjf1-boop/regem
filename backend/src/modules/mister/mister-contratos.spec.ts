import { mensagemDoRecado, type RecadoMostrado, resumoDoRecado } from '../contratos-da-loja/contratos-na-conversa';
import { PROCEDIMENTO_DO_RECADO } from '../contratos-da-loja/proposta-do-recado';
import { RECADOS } from '../contratos-da-loja/recados.textos';
import { areaDoProcedimento } from './mister-areas';
import { ehConsulta, FERRAMENTAS, ferramentasDaConversa, instrucoesDaConversa, INSTRUCOES_DO_MISTER } from './mister-agente.regras';
import { pedeEsteEnviar } from './mister-compras';
import { apresentacaoDoRecado, comAChave, fuiEuQuePedi, nomeDoRecadoVencido, porQueOPin, recadoMostrado, TEXTOS_DO_RECADO_DO_CONTRATO as T, veOsContratos } from './mister-contratos';
import { FERRAMENTA_DO_RECADO_DO_CONTRATO, FERRAMENTA_DOS_CONTRATOS, REGRA_DOS_CONTRATOS } from './mister-contratos-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

const mostrado = (numero = 9, pin = false): RecadoMostrado =>
  ({
    contratoId: 'c-1',
    lojaId: 'l-1',
    recado: {
      qual: 'boleto',
      titulo: 'Perguntar do boleto',
      sobre: 'Aluguel da Loja Norte',
      previa: {
        frase: `enviar ${numero}`,
        pin,
        avisosDoPin: pin ? ['É a primeira mensagem para a Imobiliária Exemplo: por isso pede o PIN.'] : [],
        mensagens: [
          {
            rascunhoId: 'r-1', numero, versao: 1, fornecedor: { id: 'f-1', nome: 'Imobiliária Exemplo' }, canal: 'email', para: 'contato@exemplo.test', quem: 'Caio, por e-mail', onde: 'contato@exemplo.test', impede: [],
            emPdf: false, assunto: 'Boleto de fevereiro', texto: 'Olá. O boleto de fevereiro veio diferente do contrato.\n\nPode conferir?', marcas: [],
          },
        ],
      },
    },
  }) as any;

describe('"enviar 9", de um recado de contrato', () => {
  const { texto, memoria } = mensagemDoRecado(mostrado());
  const doOrcamento = 'O pedido de orçamento 9 está pronto. Para mandar, digite "enviar 9".';
  const dasCompras = 'O rascunho 9 está pronto. Para mandar, digite enviar 9.';

  it('responde só quando o último pedido desta frase foi o meu', () => {
    expect([fuiEuQuePedi([texto], [9]), fuiEuQuePedi([memoria], [9])]).toEqual([true, true]);
    for (const outro of [doOrcamento, dasCompras]) expect([fuiEuQuePedi([outro, memoria], [9]), fuiEuQuePedi([memoria, outro], [9])]).toEqual([false, true]);
    // O pedido de outro número, no meio, não atrapalha. Sem nenhum, não se adivinha.
    expect([fuiEuQuePedi(['digite "enviar 3"', memoria], [9]), fuiEuQuePedi([], [9]), fuiEuQuePedi([memoria], [8])]).toEqual([true, false, false]);
    // Vários de uma vez: só quando cada um foi pedido sozinho, e todos por mim.
    const o3 = 'Para mandar o recado nº 3, digite "enviar 3".';
    expect([fuiEuQuePedi([memoria, o3], [9, 3]), fuiEuQuePedi([memoria], [9, 3]), fuiEuQuePedi([memoria, 'O rascunho 3: digite "enviar 3"'], [9, 3])]).toEqual([true, false, false]);
  });

  it('o que eu mesmo repito continua sendo meu; o "um de cada vez" não vira o último pedido', () => {
    expect([T.digite(9, 'enviar 9'), T.semPin(9, 'enviar 9')].map((t) => fuiEuQuePedi([t, doOrcamento], [9]))).toEqual([true, true]);
    expect(pedeEsteEnviar(T.umDeCadaVez, [9])).toBe(false);
  });
});

describe('o que a IA e a pessoa recebem', () => {
  it('à IA vai que a mensagem está abaixo, com o número e o nome: nem o texto, nem o endereço, nem a frase de mandar', () => {
    const dados = recadoMostrado(mostrado());
    expect(dados).toEqual({ mostrada: true, recado: 'recado nº 9', para: 'Imobiliária Exemplo', siga: expect.stringContaining('não diga que mandou') });
    expect(JSON.stringify(dados)).not.toMatch(/Olá|exemplo\.test|enviar/);
  });

  it('pedida duas vezes na mesma resposta, a mensagem tem a mesma chave', () => {
    expect(comAChave({ texto: 'x', memoria: 'y' }, { id: 'r-1' })).toEqual({ texto: 'x', memoria: 'y', chave: 'recado:r-1' });
  });

  it('esperando a frase, o cartão diz onde digitar; esperando o PIN, a página diz o que vai e quem decide', () => {
    const parametros = { resumo: resumoDoRecado(mostrado()), frase: 'enviar 9', numero: 9 };
    const p = { procedimento: PROCEDIMENTO_DO_RECADO, parametros };
    const itens = ['Aluguel da Loja Norte', 'Imobiliária Exemplo: Caio, por e-mail, em contato@exemplo.test'];
    expect(apresentacaoDoRecado(p, 'frase')).toEqual({ titulo: 'Mandar o recado nº 9: perguntar do boleto.', itens, detalhe: 'Para mandar, digite "enviar 9" na conversa.', valor: null, botao: 'Mandar' });
    expect(apresentacaoDoRecado(p, 'pin')).toEqual({ titulo: 'Mandar o recado nº 9: perguntar do boleto?', itens, detalhe: expect.stringMatching(/não assina, não renova e não paga.*quem decide é você\.$/), valor: null, botao: 'Mandar' });
    expect(apresentacaoDoRecado({ procedimento: 'mandar_orcamento_da_manutencao', parametros }, 'pin')).toBeNull();
    // A linha velha, sem os parâmetros, ainda diz do que se trata.
    expect(apresentacaoDoRecado({ procedimento: PROCEDIMENTO_DO_RECADO }, 'pin')).toMatchObject({ titulo: 'Mandar o recado do contrato?', itens: [] });
  });

  it('o que venceu tem nome, e a mensagem do link diz o que vai, por que o PIN e até quando', () => {
    expect([nomeDoRecadoVencido({ numero: 9 }), nomeDoRecadoVencido(null)]).toEqual(['para mandar o recado nº 9', 'para mandar o recado do contrato']);
    expect(porQueOPin({ avisosDoPin: [] })).toBeNull();
    const { previa } = mostrado(9, true).recado;
    expect(T.link('Mandar o recado nº 9.', porQueOPin(previa), '11:10')).toBe(
      'Vou fazer:\nMandar o recado nº 9.\n\nÉ a primeira mensagem para a Imobiliária Exemplo: por isso pede o PIN.\n\nConfirme no Regem com o seu PIN de aprovação. O pedido vale até 11:10.',
    );
    expect(T.link('x', null, '11:10')).not.toMatch(/null|\n\n\n/);
  });

  it('nenhuma frase promete o que não se sabe, nem diz que o Regem assina, renova ou cancela', () => {
    const frases = Object.values(T).map((f) => (typeof f === 'function' ? (f as any)(9, 'enviar 9', '11:10') : f));
    for (const f of frases) expect(f).not.toMatch(/assinei|renovei|cancelei|contratei|—|null|undefined/i);
    expect(T.naoConfirmado).toMatch(/Confira em Vencimentos › Contratos antes de mandar de novo/);
  });

  it('cada perfil com a sua parte: o presidente e o gerente veem, os outros não', () => {
    expect(['presidente', 'gerente', 'supervisao', 'execucao'].map((nivel) => veOsContratos({ nivel }))).toEqual([true, true, false, false]);
  });
});

describe('no pedido à IA', () => {
  const chave = process.env.CONTRATOS_DA_LOJA;
  afterEach(() => {
    if (chave === undefined) delete process.env.CONTRATOS_DA_LOJA;
    else process.env.CONTRATOS_DA_LOJA = chave;
  });
  const nomes = () => ferramentasDaConversa().map((f) => f.name as string);

  it('desligada, nem a regra nem as ferramentas vão, e a conversa é letra por letra a de antes; ligada, vão', () => {
    delete process.env.CONTRATOS_DA_LOJA;
    expect(nomes()).not.toEqual(expect.arrayContaining([FERRAMENTA_DOS_CONTRATOS]));
    expect(nomes()).not.toEqual(expect.arrayContaining([FERRAMENTA_DO_RECADO_DO_CONTRATO]));
    const antes = instrucoesDaConversa();
    expect(antes).not.toMatch(/contratos_da_loja|recado_do_contrato/);

    process.env.CONTRATOS_DA_LOJA = '1';
    expect(nomes()).toEqual(expect.arrayContaining([FERRAMENTA_DOS_CONTRATOS, FERRAMENTA_DO_RECADO_DO_CONTRATO]));
    expect(instrucoesDaConversa().replace(REGRA_DOS_CONTRATOS, '')).toBe(antes);
    expect(INSTRUCOES_DO_MISTER).toContain(REGRA_DOS_CONTRATOS);
  });

  it('a consulta lê e o recado não: ele escreve a mensagem, e a vez dele não roda junto com as outras', () => {
    expect([ehConsulta(FERRAMENTA_DOS_CONTRATOS), ehConsulta(FERRAMENTA_DO_RECADO_DO_CONTRATO)]).toEqual([true, false]);
  });

  it('os recados que a IA pode pedir são os da tela, e o texto nunca é campo dela', () => {
    const f = FERRAMENTAS.find((x) => x.name === FERRAMENTA_DO_RECADO_DO_CONTRATO)! as any;
    expect(f.input_schema.properties.qualRecado.enum).toEqual([...RECADOS]);
    expect(Object.keys(f.input_schema.properties)).toEqual(['qualRecado', 'deQualContrato', 'numero', 'loja']);
  });

  it('o recado feito conta na área dos papéis da loja', () => expect(areaDoProcedimento(PROCEDIMENTO_DO_RECADO)).toBe('Licenças e vistorias'));
});
