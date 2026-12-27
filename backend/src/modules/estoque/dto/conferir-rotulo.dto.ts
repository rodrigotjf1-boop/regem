import { IsIn, IsObject, IsOptional } from 'class-validator';

// O RÓTULO CONFERIDO POR UMA PESSOA (mig 628), da tela "Avisos ao cliente" (Cadastros › Cardápio):
//
// | Rota                            | Tela                                   | Campo      | Valor                                              |
// | POST /estoque/itens/:id/rotulo  | "Conferir o rótulo", com ou sem a foto | alergenos? | { conferido, contem[], podeConter[], gluten, lactose } ou null |
// |                                 |                                        | alcool?    | 'sim', 'nao' ou null (ninguém disse)               |
//
// Ausente mantém o que está gravado; nulo tira a resposta. Tem de vir ao menos uma: os alérgenos conferidos, ou só o "sim" ou "não" do
// álcool (a garrafa não traz lista de alérgenos). Quem responde é sempre uma pessoa: a leitura da foto só preenche a tela.
export class ConferirRotuloDto {
  @IsOptional()
  @IsObject({ message: 'alergenos: a marcação vem inteira, como a tela mostra.' })
  alergenos?: Record<string, unknown> | null;

  @IsOptional()
  @IsIn(['sim', 'nao'], { message: 'Contém álcool: responda sim, não ou deixe sem resposta.' })
  alcool?: 'sim' | 'nao' | null;
}
