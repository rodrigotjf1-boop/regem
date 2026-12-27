import { avisoNoModelo, avisoParaOCelular, comoFoiOEnvio, naoSaiuComCerteza, TEXTO_DO_EXTINTOR, textoParaOCelular } from './para-confirmar';

// O QUE VAI PARA O CELULAR DA PESSOA, e o que a loja fica sabendo. Quem confirma o quê tem a prova com banco (`celular-pg.teste-spec.ts`).

describe('a mensagem que chama a pessoa', () => {
  it('só o texto do extintor diz o que fazer com ele; com mais coisas, elas vão pelo nome, até seis', () => {
    expect(avisoParaOCelular('Luana Alves', [TEXTO_DO_EXTINTOR])).toBe('Luana, leia o texto do extintor antes do próximo turno e, no fim, toque em "Li e entendi".');
    expect(avisoParaOCelular('Téo', ['treino do moedor'])).toBe('Téo, falta você confirmar: treino do moedor. Confirme só o que for verdade.');
    const seis = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(avisoParaOCelular('Téo', seis)).toBe('Téo, falta você confirmar: a, b, c, d, e e f. Confirme só o que for verdade.');
    expect(avisoParaOCelular('Téo', [...seis, 'g', 'h'])).toBe('Téo, falta você confirmar: a, b, c, d, e e mais 3. Confirme só o que for verdade.');
  });

  it('o nome da peça vem do cadastro: sem quebra de linha, link nem formatação, porque a Meta recusa e a pessoa poderia tocar', () => {
    const aviso = avisoParaOCelular('*Téo*', ['luva\nde aço', 'bota https://exemplo.com/x']);
    expect(aviso).not.toMatch(/[\n*]|https?:/);
    expect(avisoNoModelo(aviso)).not.toContain('\n');
    expect(avisoNoModelo('Téo, leia.')).toBe('Téo, leia. É na mesma página dos seus turnos.');
    expect(textoParaOCelular('Burger da Praça', 'Téo, leia.', 'https://x/t/abc')).toBe('📋 Burger da Praça avisa:\nTéo, leia.\nÉ no link abaixo.\nhttps://x/t/abc');
  });
});

describe('o que a loja fica sabendo do envio', () => {
  it('só diz "mandado" quando saiu; o que não saiu traz o motivo e uma saída, e a dúvida é dita como dúvida', () => {
    const resultados = ['enviado', 'sem_telefone', 'equipe_na_conversa', 'fora_da_janela', 'sem_modelo', 'falhou'] as const;
    const frases = resultados.map((resultado) => comoFoiOEnvio('Téo', { resultado, porque: null }));
    expect(frases.map((x) => x.mandou)).toEqual([true, false, false, false, false, false]);
    expect(frases.map((x) => /^(Mandado|Não saiu: |O WhatsApp da loja não confirmou)/.exec(x.feito)?.[1])).toEqual([
      'Mandado', 'Não saiu: ', 'Não saiu: ', 'Não saiu: ', 'Não saiu: ', 'O WhatsApp da loja não confirmou',
    ]);
    expect(resultados.filter(naoSaiuComCerteza)).toEqual(['sem_telefone', 'equipe_na_conversa', 'fora_da_janela', 'sem_modelo']);
  });
});
