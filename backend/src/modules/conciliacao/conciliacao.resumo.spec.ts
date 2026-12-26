import { comoEstaOResumo, emailDoResumo, ESPERAS_MIN, type ResumoDoMes } from './conciliacao.resumo';

// O resumo do mês fechado à contabilidade (CN-18): o que vai no e-mail e o que a tela diz dele.

const MES: ResumoDoMes = {
  empresa: 'Rede de Teste',
  mes: '2026-11',
  fechadoEm: '2026-12-04',
  recebiveis: 41,
  deviaCentavos: 5_231_840,
  caiuCentavos: 5_229_970,
  canais: [
    { canal: '99', deviaCentavos: 1_231_840, caiuCentavos: 1_230_600 },
    { canal: 'dep', deviaCentavos: 4_000_000, caiuCentavos: 3_999_370 },
  ],
  diferencas: [
    { tipo: 'taxa', quantas: 1, centavos: 1_240 },
    { tipo: 'diferenca', quantas: 1, centavos: 630 },
    { tipo: 'falta', quantas: 2, centavos: 0 },
  ],
  noLugarDo: null,
};

it('leva os totais por canal e as diferenças pelo tipo, e diz que o extrato não vai', () => {
  const e = emailDoResumo(MES);
  expect(e.assunto).toBe('Rede de Teste: conciliação de novembro de 2026');
  expect(e.texto).toBe(
    [
      'Rede de Teste conciliou novembro de 2026 com o extrato do banco e fechou o mês em 04/12/2026.',
      '41 recebíveis: R$ 52.318,40 deviam cair e R$ 52.299,70 caíram. A diferença é de −R$ 18,70.',
      'Por canal\n- 99: devia cair R$ 12.318,40, caiu R$ 12.306,00\n- Dinheiro depositado: devia cair R$ 40.000,00, caiu R$ 39.993,70',
      'A diferença\n- Taxa acima do combinado (1): −R$ 12,40\n- Diferença no repasse (1): −R$ 6,30',
      'Aqui vão só os totais. O extrato do banco não vai neste resumo: para o detalhe, fale com a empresa.',
      'Enviado pelo Regem a pedido de Rede de Teste.',
    ].join('\n\n'),
  );
  for (const valor of ['R$ 52.318,40', 'R$ 12.306,00', 'Dinheiro depositado', '−R$ 6,30']) expect(e.html).toContain(valor);
});

it('o mês que bateu não tem a parte da diferença, e o reaberto diz que vale no lugar do anterior', () => {
  const e = emailDoResumo({ ...MES, caiuCentavos: MES.deviaCentavos, diferencas: [], noLugarDo: '2026-12-04', fechadoEm: '2026-12-10' });
  expect(e.texto).toContain('R$ 52.318,40 caíram. Não há diferença.');
  expect(e.texto).toContain('O mês foi reaberto: este resumo vale no lugar do que foi em 04/12/2026.');
  expect(`${e.texto}${e.html}`).not.toContain('A diferença');
});

it('o nome da empresa vai como texto, sem marcação e numa linha só', () => {
  const e = emailDoResumo({ ...MES, empresa: 'Bar <b>&\n Cia' });
  expect(e.assunto).toBe('Bar <b>& Cia: conciliação de novembro de 2026');
  expect(e.html).toContain('Bar &lt;b&gt;&amp; Cia conciliou');
  expect(e.html).not.toContain('<b>');
});

it('a tela diz para onde foi, que está saindo, que tenta de novo ou como tentar outra vez', () => {
  const r = { para: 'contato@escritorio.example', em: null, tentativas: 0 };
  expect(comoEstaOResumo(null)).toBeNull();
  expect(comoEstaOResumo(r)).toEqual({ situacao: 'na_fila', texto: 'O resumo está saindo para contato@escritorio.example.' });
  expect(comoEstaOResumo({ ...r, tentativas: 3 })).toEqual({ situacao: 'na_fila', texto: 'O resumo para contato@escritorio.example ainda não saiu. O Regem tenta de novo sozinho.' });
  expect(comoEstaOResumo({ ...r, tentativas: ESPERAS_MIN.length })).toMatchObject({ situacao: 'nao_saiu', texto: expect.stringContaining('desligue e ligue de novo o resumo à contabilidade, em Ajustes') });
  expect(comoEstaOResumo({ ...r, em: '2026-12-04T21:42:10.000Z', tentativas: 2 })).toEqual({ situacao: 'enviado', texto: 'O resumo foi para contato@escritorio.example em 04/12, às 18:42.' });
});
