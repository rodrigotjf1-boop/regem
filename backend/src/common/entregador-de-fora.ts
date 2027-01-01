import { ehServidorLocal } from './modo';

// ENTREGADOR DE FORA, QUANDO FALTA O DA CASA (fases EF1 e EF2 do protótipo `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13; mig 656,
// só nuvem) — a CHAVE.
//
// O módulo que faz a conta dos da casa, pede o preço ao iFood Sob Demanda e chama a corrida é `modules/entregador-de-fora`, e só sobe na
// NUVEM. Quem sobe também no servidor da loja (o aviso ao cliente, os módulos ligados) lê só esta chave.
//
// DESLIGADA (o padrão), nada muda: o "Quem leva?", o Painel, o aviso de "saiu" e os relatórios são os de sempre, nenhum preço é pedido e
// nenhum evento do iFood é olhado de outro jeito.

/** Ligada NESTA instalação? Só na nuvem e só com `ENTREGADOR_DE_FORA=1` (o dono liga). No servidor da loja é sempre não. */
export const entregadorDeForaLigado = (): boolean => !ehServidorLocal() && process.env.ENTREGADOR_DE_FORA === '1';

/** Os serviços de entrega: o iFood Sob Demanda e, na loja com a credencial dela, a Lalamove (EF3, mig 669). */
export type ServicoDeFora = 'ifood' | 'lalamove';
/** Como cada um entra numa frase, num lugar só: o nome, "o iFood" e "a Lalamove", "do" e "da", onde a pessoa confere uma corrida e com quem ela fala. */
export type FalaDoServico = { nome: string; o: string; O: string; do: string; onde: string; fale: string };
export const FALA_DO_SERVICO: Readonly<Record<ServicoDeFora, FalaDoServico>> = {
  ifood: { nome: 'iFood', o: 'o iFood', O: 'O iFood', do: 'do iFood', onde: 'no Portal do Parceiro', fale: 'Fale com o iFood pelo Portal do Parceiro.' },
  lalamove: { nome: 'Lalamove', o: 'a Lalamove', O: 'A Lalamove', do: 'da Lalamove', onde: 'no painel da Lalamove', fale: 'Fale com ela pelo painel da Lalamove.' },
};
