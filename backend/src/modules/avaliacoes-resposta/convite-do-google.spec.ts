import { textoDepoisDaNota } from '../avaliacao-pedido/formulario-da-nota';
import { googleDaNota, NOTA_DO_GOOGLE } from '../avaliacao-pedido/nota-do-pedido';

// O CONVITE PARA O GOOGLE continua só na nota 5 (regra do dono, 18/11/2026). As avaliações com resposta não mudam isso: a prova passa pelos
// dois caminhos em que o cliente dá a nota — a página do pedido e o formulário do WhatsApp.
const LINK = 'https://g.page/r/abc123/review';

describe('o convite para o Google', () => {
  it('sai só para a nota 5, na página do pedido e no WhatsApp', () => {
    expect(NOTA_DO_GOOGLE).toBe(5);
    for (const nota of [1, 2, 3, 4, 5]) {
      const naPagina = googleDaNota(nota, LINK);
      const noWhatsapp = textoDepoisDaNota({ nome: 'Cliente', nota, caso: nota <= 2, google: naPagina, pedidoNumero: '10', foraDoHorario: null });
      expect([nota, naPagina, noWhatsapp.includes(LINK), /google/i.test(noWhatsapp)]).toEqual(nota === 5 ? [5, LINK, true, true] : [nota, null, false, false]);
    }
  });
});
