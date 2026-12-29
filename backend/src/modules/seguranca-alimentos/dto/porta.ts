import * as cozinha from '../../cozinha/dto/cozinha.dto';
import { exigirDisponivel } from '../alimentos.comum';

// O corpo, a consulta e o endereço, lidos como na cozinha, mas só com a peça ligada: desligada, a resposta é sempre a mesma recusa (409
// `ALIMENTOS_INDISPONIVEL`), sem dizer se o pedido estava certo. As rotas que valem com ela desligada (`para-mim`, a lista dos fora de venda
// e "Voltar a vender") usam as da cozinha direto.

export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  exigirDisponivel();
  return cozinha.lerPelaPorta(Classe, corpo);
}

export function semCampos(corpo: unknown): void {
  exigirDisponivel();
  cozinha.semCampos(corpo);
}

export function idDaRota(id: string): string {
  exigirDisponivel();
  return cozinha.idDaRota(id);
}
