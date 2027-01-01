// "Que retirada é esta?" (CX5; CX-9): a única coisa do caixa dos próximos dias que a conversa grava. Quem pode, o que a mensagem mostra, e o que fica fora do plano, do
// aprendizado e do pedido ao presidente. A conta e a escolha da retirada são da área (`caixa-90-dias/caixa-na-conversa.spec.ts`).
import { oQueAnoto, type RetiradaParaAnotar } from '../caixa-90-dias/caixa-na-conversa';
import { ASSUNTOS_DO_CAIXA, O_QUE_E_A_RETIRADA } from '../caixa-90-dias/listas-da-conversa';
import { ACOES, ACOES_DO_MISTER, conferirAcao, sigaDaAcao } from './mister-acoes';
import { recusaPeloPerfil } from './mister-acoes-perfil';
import {
  ACAO_DA_RETIRADA, ACOES_DA_RETIRADA, apresentacaoDaRetirada, BOTOES_DA_RETIRADA, DEFINICOES_DA_RETIRADA, ehAcaoDaRetirada, NA_AUDITORIA_DA_RETIRADA, perguntaDaRetirada, retiradaPreparada, TEXTOS_DA_RETIRADA as T,
} from './mister-acoes-retirada';
import { ehConsulta, FERRAMENTAS, ferramentasDaConversa, instrucoesDaConversa, INSTRUCOES_DO_MISTER } from './mister-agente.regras';
import { podeAprender } from './mister-aprendizado';
import { areaDoProcedimento } from './mister-areas';
import { lerPassos } from './mister-plano';
import { FERRAMENTA_DA_PREVISAO, REGRA_DA_PREVISAO } from './mister-previsao-do-caixa-ferramentas';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';

/* eslint-disable @typescript-eslint/no-explicit-any */

const RETIRADA: RetiradaParaAnotar = { id: 'r-1', versao: 2, qual: 'R$ 6.000,00, na sexta, 22/01', oQueE: 'adiantamento', quemId: 'p-1', quem: 'Teodora Exemplo', minha: true, antes: null };
const preparada = () => retiradaPreparada({ retirada: RETIRADA, ...oQueAnoto(RETIRADA) });

describe('quem pode, e com que confirmação', () => {
  const recusa = (e: object) => recusaPeloPerfil({ nivel: 'presidente', verValores: true, presa: null, permissoes: {}, ...e } as any, ACAO_DA_RETIRADA);

  it('uma ação só, de um toque, do presidente; nada mais do caixa se faz pela conversa', () => {
    expect([...ACOES_DA_RETIRADA]).toEqual([ACAO_DA_RETIRADA]);
    expect(ACOES[ACAO_DA_RETIRADA]).toBe(DEFINICOES_DA_RETIRADA[ACAO_DA_RETIRADA]);
    expect([ACOES[ACAO_DA_RETIRADA].nivel, ACOES[ACAO_DA_RETIRADA].soPresidente, areaDoProcedimento(ACAO_DA_RETIRADA)]).toEqual(['botao', true, 'Financeiro']);
    // A única que o filtro acha é renovar o prazo da ligação da IA do dono, que só lê: não é dinheiro nem contrato.
    expect(ACOES_DO_MISTER.filter((a) => /emprest|credito|antecip|limite_do|proposta|contrat|renova|assin/.test(a))).toEqual(['ia_renovar']);
  });

  it('o gerente, mesmo com o Financeiro no perfil, e o presidente de uma loja só recebem o motivo, sem valor nem nome', () => {
    for (const e of [{ nivel: 'gerente', permissoes: { financeiro: true, ver_financeiro: true } }, { presa: 'loja-1' }])
      expect(recusa(e)).toEqual({ erro: T.soPresidente, motivo: expect.objectContaining({ motivo: 'perfil' }) });
    expect(recusa({})).toBeNull();
  });

  it('sem o PIN da sessão em dia, pede o PIN antes: a mensagem mostra o valor', () => expect(recusa({ verValores: false })).toMatchObject({ erro: T.pedeOPin }));
});

describe('o que a mensagem mostra e o que a proposta guarda', () => {
  it('a retirada, de quem é e o que foi, com os dois botões, que cabem no WhatsApp', () => {
    const p = preparada();
    expect(perguntaDaRetirada(p.resumo, ACOES[ACAO_DA_RETIRADA].prazoMin)).toBe(
      'Anotar o que foi a retirada.\nA retirada: R$ 6.000,00, na sexta, 22/01\nDe quem: você\nO que foi: Adiantamento\n\nAnoto assim? A pergunta vale por 1 hora.',
    );
    for (const b of Object.values(BOTOES_DA_RETIRADA)) expect(b.length).toBeLessThanOrEqual(20);
    // Só o que foi mostrado é gravado (V125).
    expect(p.parametros).toEqual({ acao: ACAO_DA_RETIRADA, titulo: 'Anotar o que foi a retirada.', linhas: oQueAnoto(RETIRADA).linhas, retirada: RETIRADA });
    expect(p.alvo).toBe('r-1');
  });

  it('o que a IA mandou não vai adiante: a conferência da ação só devolve qual é', () => {
    expect(conferirAcao(ACAO_DA_RETIRADA, { acao: ACAO_DA_RETIRADA, daRetirada: { valorDaRetirada: '1' }, retirada: { id: 'x' } })).toEqual({ parametros: { acao: ACAO_DA_RETIRADA }, resumo: '' });
  });

  it('em Para você, o mesmo que a mensagem disse, com o botão dela', () => {
    expect(apresentacaoDaRetirada({ procedimento: ACAO_DA_RETIRADA, parametros: preparada().parametros })).toEqual({ titulo: 'Anotar o que foi a retirada?', itens: oQueAnoto(RETIRADA).linhas, detalhe: null, valor: null, botao: 'Anotar' });
    expect([apresentacaoDaRetirada({ procedimento: 'sangria', parametros: preparada().parametros }), apresentacaoDaRetirada({ procedimento: ACAO_DA_RETIRADA })]).toEqual([null, null]);
  });

  it('a auditoria da empresa diz só onde ver, e nenhuma frase diz que o dinheiro andou', () => {
    expect(NA_AUDITORIA_DA_RETIRADA).not.toMatch(/R\$|Teodora|adiantamento/i);
    for (const f of [...Object.values(T), NA_AUDITORIA_DA_RETIRADA]) expect(f).not.toMatch(/paguei|transferi|devolvi|—|undefined|null/i);
    expect(sigaDaAcao(ACAO_DA_RETIRADA)).toBe(T.siga);
    expect(TEXTOS_DA_PROPOSTA.autorizada(ACAO_DA_RETIRADA)).toBe('Anotando agora…');
  });
});

describe('o que ela não é', () => {
  it('não entra num plano e não vira exemplo da empresa', () => {
    expect(lerPassos([{ acao: 'mudar_preco' }, { acao: ACAO_DA_RETIRADA }])).toEqual({ erro: expect.stringContaining('Passo 2: a anotação de uma retirada vai num pedido à parte') });
    expect(podeAprender(ACAO_DA_RETIRADA)).toBe(false);
    expect([ehAcaoDaRetirada(ACAO_DA_RETIRADA), ehAcaoDaRetirada('sangria'), ehAcaoDaRetirada(undefined)]).toEqual([true, false, false]);
  });
});

describe('no pedido à IA', () => {
  const chave = process.env.CAIXA_90_DIAS;
  afterEach(() => {
    if (chave === undefined) delete process.env.CAIXA_90_DIAS;
    else process.env.CAIXA_90_DIAS = chave;
  });
  const daConversa = (nome: string): any => ferramentasDaConversa().find((f) => f.name === nome);

  it('desligada, nem a regra, nem a consulta, nem a ação vão, e a conversa é letra por letra a de antes; ligada, vão', () => {
    delete process.env.CAIXA_90_DIAS;
    const antes = instrucoesDaConversa();
    expect(antes).not.toMatch(/previsao_do_caixa|anotar_retirada/);
    expect(daConversa(FERRAMENTA_DA_PREVISAO)).toBeUndefined();
    const acao = daConversa('propor_acao').input_schema.properties;
    expect([acao.acao.enum.includes(ACAO_DA_RETIRADA), 'daRetirada' in acao]).toEqual([false, false]);

    process.env.CAIXA_90_DIAS = '1';
    expect(instrucoesDaConversa().replace(REGRA_DA_PREVISAO, '')).toBe(antes);
    expect(INSTRUCOES_DO_MISTER).toContain(REGRA_DA_PREVISAO);
    const ligada = daConversa('propor_acao').input_schema.properties;
    expect([ligada.acao.enum.includes(ACAO_DA_RETIRADA), ligada.daRetirada.properties.oQueFoiARetirada.enum]).toEqual([true, [...O_QUE_E_A_RETIRADA]]);
    expect(daConversa(FERRAMENTA_DA_PREVISAO).input_schema.properties.assuntoDoCaixa.enum).toEqual([...ASSUNTOS_DO_CAIXA]);
  });

  it('a consulta só lê, e o plano não tem campo nenhum da retirada', () => {
    expect(ehConsulta(FERRAMENTA_DA_PREVISAO)).toBe(true);
    expect(JSON.stringify(FERRAMENTAS.find((f) => f.name === 'propor_plano'))).not.toMatch(/daRetirada|anotar_retirada/);
  });
});
