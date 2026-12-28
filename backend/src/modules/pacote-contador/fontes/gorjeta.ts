// A GORJETA DO MÊS: a taxa de serviço e a parte de cada pessoa. A divisão é da fase D4 dos prazos das pessoas, que ainda não existe; quando existir,
// entra só por aqui: esta função passa a ler o mês fechado, e a composição, o arquivo e a página já sabem o que fazer com ele. Até lá a parte diz
// que não está ligada, e a taxa de serviço do mês continua no arquivo das vendas.
import type { OndeFica } from '../pacote.textos';
import type { FatosGorjeta } from '../pacote.fatos';
import { naoLigada, type Lida } from './comum';

export const lerGorjeta = (): Lida<FatosGorjeta & { onde: OndeFica | null }> => naoLigada('A divisão da gorjeta ainda não é feita no Regem', null);
