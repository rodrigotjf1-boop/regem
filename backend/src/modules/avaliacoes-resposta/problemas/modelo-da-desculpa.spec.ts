import { temOferta, temValor } from '../../../common/resposta-publica';
import { papelDoModelo } from '../../whatsapp/modelos-por-conta';
import { CATALOGO_UTILIDADE, componentesDoModelo, WhatsappCloudService } from '../../whatsapp/whatsapp-cloud.service';
import { MODELO_DA_DESCULPA } from './problemas.leitura';
import { MOTIVOS_DO_PROBLEMA } from './problemas.regras';
import { oQueReconhece } from './problemas.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DESCULPA COM A CONVERSA FECHADA (RC3): o texto que a Meta libera antes. É de utilidade (responde a um pedido da pessoa), sai pelo número
// principal, e nunca promete nada: com brinde ou desconto, a Meta o trataria como propaganda, e a lei pede só a resposta.

describe('o modelo desculpa_do_pedido', () => {
  const m = CATALOGO_UTILIDADE.find((x) => x.nome === MODELO_DA_DESCULPA)!;
  const svc: any = new WhatsappCloudService({} as any);

  it('utilidade do número principal, nas regras da Meta, com três variáveis e o exemplo que o Regem manda de verdade', () => {
    expect(m).toMatchObject({ evento: 'desculpa_do_pedido', cabecalho: '', botoes: [] });
    expect(CATALOGO_UTILIDADE.filter((x) => x.nome === m.nome || x.evento === m.evento)).toHaveLength(1);
    expect(papelDoModelo({ nome: m.nome, categoria: 'UTILITY', evento: m.evento })).toBe('principal');
    expect(svc.validarCorpoTemplate(m.corpo, 'corpo')).toBeNull();
    expect(m.corpo.match(/\{\{\d+\}\}/g)).toEqual(['{{1}}', '{{2}}', '{{3}}']);
    expect(m.exemplo).toEqual(['Helena', '1198', oQueReconhece({ motivo: 'atraso', confirmado: true, atraso: 40, produtos: [], saiuCerto: false })]);
    expect(componentesDoModelo(m.exemplo!)).toEqual([{ type: 'body', parameters: m.exemplo!.map((text) => ({ type: 'text', text })) }]);
  });

  it('nenhum problema põe oferta, valor, quebra de linha ou lacuna na frase', () => {
    for (const motivo of [...MOTIVOS_DO_PROBLEMA, null])
      for (const confirmado of [true, false])
        for (const saiuCerto of [true, false])
          for (const produtos of [[], ['Refrigerante lata', 'Molho da casa', 'Batata', 'Suco']]) {
            const frase = oQueReconhece({ motivo, confirmado, atraso: motivo === 'atraso' && confirmado ? 40 : null, produtos, saiuCerto });
            const texto = m.corpo.replace('{{3}}', frase);
            expect([frase, temOferta(texto), temValor(texto)]).toEqual([frase, false, false]);
            expect(frase).toMatch(/^\p{Lu}[^\n\t]*\.$/u);
            expect(frase).not.toMatch(/ {2}|undefined|null|\{|\}/);
          }
  });
});
