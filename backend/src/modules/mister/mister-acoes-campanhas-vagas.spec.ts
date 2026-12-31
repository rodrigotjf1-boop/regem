import {
  ACOES_DAS_CAMPANHAS, ACOES_DAS_VAGAS, ACOES_DE_CAMPANHA_E_VAGA, apresentacaoDeCampanhaOuVaga, botoesDeCampanhaOuVaga, cabeNaMensagem, campanhaPreparada, conferirCampanhaOuVaga, conviteDaVaga,
  DEFINICOES_DE_CAMPANHA_E_VAGA, ehDeCampanhaOuVaga, naAuditoriaDeCampanhaOuVaga, ondeFica, perguntaDeCampanhaOuVaga, recusaDaLei, textoDaVagaPreparado, TEXTOS_DE_CAMPANHA_E_VAGA, veAsVagas, viroUmaProposta,
} from './mister-acoes-campanhas-vagas';

// ESCREVER UMA CAMPANHA, CONVIDAR E USAR UM TEXTO DE VAGA (CV5), as regras puras: o que a mensagem mostra é o que a proposta guarda, e nenhuma destas ações
// manda campanha, aprova ou recusa alguém. Com o banco: `campanhas-no-mister-pg.teste-spec.ts` e `vagas-no-mister-pg.teste-spec.ts`.

const CONVITE = {
  vagaId: 'v1', vaga: 'Chapa', lojaId: 'c', loja: 'Loja Centro', pessoas: [{ id: 'f1', nome: 'Ariel' }, { id: 'f2', nome: 'Jaci' }], mensagem: 'Oi! Quer conversar com a gente?',
  horarios: ['quarta, 14/04, às 15:30', 'quarta, 14/04, às 16:00'], fora: ['Cris: já tem entrevista marcada'],
};

describe('as três ações', () => {
  it('são de botão, com a permissão da tela, por uma hora; nenhuma manda campanha nem decide sobre uma pessoa', () => {
    expect([...ACOES_DE_CAMPANHA_E_VAGA]).toEqual([...ACOES_DAS_CAMPANHAS, ...ACOES_DAS_VAGAS]);
    for (const a of ACOES_DE_CAMPANHA_E_VAGA) expect(DEFINICOES_DE_CAMPANHA_E_VAGA[a]).toMatchObject({ id: a, nivel: 'botao', prazoMin: 60 });
    expect(ACOES_DE_CAMPANHA_E_VAGA.map((a) => DEFINICOES_DE_CAMPANHA_E_VAGA[a].permissao)).toEqual(['delivery', 'candidatos', 'candidatos']);
    for (const a of ['mandar_campanha', 'aprovar_candidato', 'recusar_candidato', 'avisar_banco', 'abrir_vaga', '', null]) expect(ehDeCampanhaOuVaga(a)).toBe(false);
  });
  it('os botões cabem no WhatsApp', () => {
    for (const a of ACOES_DE_CAMPANHA_E_VAGA) for (const t of Object.values(botoesDeCampanhaOuVaga(a))) expect([t, t.length <= 20]).toEqual([t, true]);
  });
  it('o que a pessoa disse não vai adiante sem ser conferido', () => {
    expect(conferirCampanhaOuVaga('escrever_campanha')).toEqual({ parametros: { acao: 'escrever_campanha' }, resumo: '' });
  });
  it('as vagas são do presidente e do gerente que vê Candidatos', () => {
    const p = (candidatos: boolean) => ({ candidatos }) as never;
    expect([veAsVagas({ nivel: 'presidente' }), veAsVagas({ nivel: 'gerente', permissoes: p(true) }), veAsVagas({ nivel: 'gerente', permissoes: p(false) }), veAsVagas({ nivel: 'execucao', permissoes: p(true) })]).toEqual([true, true, false, false]);
  });
});

describe('o que a mensagem mostra', () => {
  it('a campanha escrita: o texto inteiro, para quem, e que nada sai agora; os avisos da lei também', () => {
    const p = campanhaPreparada({ texto: 'Quinta tem costela.', lojaId: 'c', loja: 'Loja Centro', avisos: ['"Última chance" só se o prazo for de verdade.'] });
    expect(p.resumo.split('\n')).toEqual([
      'Guardar esta campanha como proposta, para os clientes da Loja Centro', '"Quinta tem costela."', '• Nada sai agora: ela espera o presidente, com quem recebe e o custo', '• Confira: "Última chance" só se o prazo for de verdade.',
    ]);
    expect([p.unidadeId, p.parametros.fazer]).toEqual(['c', { texto: 'Quinta tem costela.' }]);
    expect(campanhaPreparada({ texto: 'Quinta tem costela.', lojaId: null, loja: null, avisos: [] })).toMatchObject({ unidadeId: null, resumo: expect.stringContaining('de todas as lojas') });
    // Outro texto é outra proposta: a pergunta de antes não vale por ele.
    expect(p.alvo).not.toBe(campanhaPreparada({ texto: 'Sexta tem costela.', lojaId: 'c', loja: 'Loja Centro', avisos: [] }).alvo);
  });
  it('o convite guarda só o que a mensagem mostrou: as fichas pelo id, e os nomes já curtos', () => {
    const p = conviteDaVaga(CONVITE);
    expect(p.parametros.fazer).toEqual({ vagaId: 'v1', candidatoIds: ['f1', 'f2'], mensagem: 'Oi! Quer conversar com a gente?' });
    expect(p.resumo).toContain('Convidar Ariel e Jaci para a entrevista da vaga de chapa, na Loja Centro');
    expect(p.resumo).toContain('• Fica de fora: Cris: já tem entrevista marcada');
    expect(perguntaDeCampanhaOuVaga('convidar_para_entrevista', p.resumo, 60)).toMatch(/\n\nConvido\? A pergunta vale por 1 hora\.$/);
  });
  it('o texto da vaga guarda a versão que a pessoa viu', () => {
    const p = textoDaVagaPreparado({ vagaId: 'v1', vaga: 'Chapa', lojaId: 'c', loja: 'Loja Centro', versao: 3, texto: 'Vaga de chapa, de sexta a domingo.' } as never);
    expect([p.parametros.fazer, p.resumo]).toEqual([{ vagaId: 'v1', vaga: 'Chapa', versao: 3, texto: 'Vaga de chapa, de sexta a domingo.' }, 'Usar este texto na vaga de chapa, na Loja Centro\n"Vaga de chapa, de sexta a domingo."']);
  });
  it('o que não cabe na mensagem com botões não se propõe cortado', () => {
    expect(cabeNaMensagem('usar_texto_da_vaga', `"${'x'.repeat(900)}"`)).toBe(true);
    expect(cabeNaMensagem('usar_texto_da_vaga', `"${'x'.repeat(1000)}"`)).toBe(false);
  });
  it('o cartão de "Para você" traz as mesmas linhas; o que não é daqui, nada', () => {
    const p = conviteDaVaga(CONVITE);
    expect(apresentacaoDeCampanhaOuVaga({ procedimento: 'convidar_para_entrevista', parametros: p.parametros })).toEqual({
      titulo: 'Convidar Ariel e Jaci para a entrevista da vaga de chapa, na Loja Centro?', itens: expect.arrayContaining(['A mensagem: "Oi! Quer conversar com a gente?"', 'Fica de fora: Cris: já tem entrevista marcada']), detalhe: null, valor: null, botao: 'Convidar',
    });
    expect(apresentacaoDeCampanhaOuVaga({ procedimento: 'pausar_canal', parametros: p.parametros })).toBeNull();
    expect(apresentacaoDeCampanhaOuVaga({ procedimento: 'convidar_para_entrevista', parametros: {} })).toBeNull();
  });
});

describe('o que se diz', () => {
  it('ninguém ouve que mandou, convidou ou mudou antes do toque', () => {
    expect(TEXTOS_DE_CAMPANHA_E_VAGA.siga('escrever_campanha')).toContain('não diga que a campanha saiu nem que ficou guardada');
    expect(TEXTOS_DE_CAMPANHA_E_VAGA.siga('convidar_para_entrevista')).toContain('não diga que convidou');
    expect(TEXTOS_DE_CAMPANHA_E_VAGA.siga('usar_texto_da_vaga')).toContain('não diga que o texto mudou');
  });
  it('a campanha guardada diz o número, sem a frase de mandar: ela só vem depois de a pessoa ver quem recebe e o custo', () => {
    for (const presidente of [true, false]) expect(viroUmaProposta(3, presidente)).not.toMatch(/enviar \d/);
    expect(viroUmaProposta(3, true)).toMatch(/^Virou a campanha nº 3\. Nada saiu ainda\. .*me peça para mostrar a campanha\.$/);
    expect(viroUmaProposta(3, false)).toMatch(/Quem manda é o presidente, e ela já aparece para ele\.$/);
  });
  it('o que a lei não deixa chega à IA com o motivo, a troca e a regra', () => {
    expect(recusaDaLei({ erro: 'Assim a lei não deixa.', porque: ['Um motivo.', 'Outro.'], noLugar: 'a raspadinha', norma: 'Lei 5.768', siga: 'Diga o motivo.' })).toBe('Assim a lei não deixa. Um motivo. Outro. No lugar: a raspadinha. A regra: Lei 5.768. Diga o motivo.');
    expect(recusaDaLei({ erro: 'Falta o texto.' })).toBe('Falta o texto.');
  });
  it('na auditoria fica onde ver, e não quem foi chamado', () => {
    expect(naAuditoriaDeCampanhaOuVaga('convidar_para_entrevista')).toBe('O que foi feito está em Pessoas › Candidatos › Vagas abertas.');
    expect(ondeFica('escrever_campanha')).toBe('Delivery › Marketing › Propostas');
  });
});
