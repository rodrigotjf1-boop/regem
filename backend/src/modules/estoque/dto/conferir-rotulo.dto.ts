import { ArrayMaxSize, IsArray, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

// O RÓTULO CONFERIDO POR UMA PESSOA (mig 628), da tela "Avisos ao cliente" (Cadastros › Cardápio):
//
// | Rota                            | Tela                                   | Campo      | Valor                                              |
// | POST /estoque/itens/:id/rotulo  | "Conferir o rótulo", com ou sem a foto | alergenos? | { conferido, contem[], podeConter[], gluten, lactose } ou null |
// |                                 |                                        | alcool?    | 'sim', 'nao' ou null (ninguém disse)               |
// |                                 |                                        | marcas?    | as marcas do insumo que a tela mostrava            |
//
// Ausente mantém o que está gravado; nulo tira a resposta. Tem de vir ao menos uma: os alérgenos conferidos, ou só o "sim" ou "não" do
// álcool (a garrafa não traz lista de alérgenos). Quem responde é sempre uma pessoa: a leitura da foto só preenche a tela. As marcas não
// mudam por aqui: dizem de qual rótulo é a conferência, e a que entrou no cadastro com a tela aberta continua pedindo a dela.
export class ConferirRotuloDto {
  @IsOptional()
  @IsObject({ message: 'alergenos: a marcação vem inteira, como a tela mostra.' })
  alergenos?: Record<string, unknown> | null;

  @IsOptional()
  @IsIn(['sim', 'nao'], { message: 'Contém álcool: responda sim, não ou deixe sem resposta.' })
  alcool?: 'sim' | 'nao' | null;

  @IsOptional()
  @IsArray({ message: 'marcas: a lista vem inteira, como a tela recebeu.' })
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  marcas?: string[];
}
