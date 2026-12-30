// A PARTE "LOJA" DA SAÚDE E SEGURANÇA DO TRABALHO (protótipo `mockups/regem-saude-e-seguranca.html`, "A loja"; mig 642): as formas do que o
// servidor devolve. Os itens, a gaveta de cada um, as ações, os botões que valem agora e os dias que cada campo aceita chegam prontos: a tela
// não decide nem conta nada. Os limites e as escolhas são os da porta (`npm run check:saude-trabalho` compara).
import type { Fonte } from './prazos-pessoas';
import type { BotaoNaTela, ComoConfirma, DadoDaGaveta, Faixa, LinhaNaTela, Tom } from './saude-trabalho';

/** O `alvo` de cada botão é o que ele toca: o papel, a ação, a contagem, "moedor/<pessoa>" no treino, a rota onde o texto se escreve. */
export type FazerNaLoja =
  | 'revisto' | 'escrever' | 'abrir_papel' | 'abrir_aparelhos' | 'desfazer_programa'
  | 'acao_nova' | 'acao_feita' | 'ver_foto' | 'desfazer_acao'
  | 'treino'
  | 'nomear' | 'treino_prevencao' | 'pedir_nomeacao' | 'abrir_documento' | 'desfazer_nomeacao'
  | 'abrir_texto' | 'liberar_texto' | 'desistir_texto'
  | 'entraram' | 'sairam'
  | 'ver_foto_da_saida' | 'pedir_foto' | 'criar_item' | 'parar_item' | 'publicar' | 'lembrar' | 'vistoria';
export type BotaoDaLoja = BotaoNaTela<FazerNaLoja>;
export type LinhaDaLoja = LinhaNaTela<FazerNaLoja>;

export interface ParteDaGaveta {
  titulo: string;
  /** O que alguém escreveu, com a linha pequena de onde veio. */
  frase: { texto: string; sub: string } | null;
  dados: DadoDaGaveta[];
  linhas: LinhaDaLoja[];
  /** Uma lista de coisas, sem botão. */
  pontos: string[];
  dica: string | null;
  fonte: Fonte | null;
}
export interface ItemNaTela {
  chave: string;
  nome: string;
  sub: string;
  tom: Tom;
  selo: string;
  gaveta: { topo: Faixa; partes: ParteDaGaveta[]; pe: BotaoDaLoja[] };
}
/** `versao`: a da gaveta da pessoa, que o treino pede. `anota`: quem abriu a tela pode anotar nela. `de`: o primeiro dia que um treino dela aceita. */
export interface PessoaDaLoja { id: string; nome: string; versao: string; anota: boolean; de: string }
export interface Janela { de: string; ate: string }
export interface DialogosDaLoja {
  pessoas: PessoaDaLoja[];
  confirma: ComoConfirma;
  /** `pedeArquivo`: já há o papel de um programa em Vencimentos, e o da revisão entra no lugar dele. */
  revisto: Janela & { pedeArquivo: boolean };
  escrever: { titulo: string; texto: string } | null;
  acao: Janela;
  acaoFeita: Janela;
  nomear: (Janela & { atual: string | null; frase: string }) | null;
  treinoPrevencao: Janela | null;
  texto: { ideia: string };
}
export interface LojaNaTela {
  hoje: string;
  presidente: boolean;
  /** Falso para quem só lê (o suporte da DMS). */
  podeGravar: boolean;
  loja: { id: string; nome: string };
  /** Para escolher outra: só quando quem pede vê mais de uma. */
  lojas: { id: string; nome: string }[];
  faixa: Faixa;
  itens: ItemNaTela[];
  acoes: { conta: string; linhas: LinhaDaLoja[]; nova: BotaoDaLoja | null };
  cresce: { texto: string; linhas: LinhaDaLoja[]; dica: string; fonte: Fonte | null };
  dialogos: DialogosDaLoja | null;
  /** O estado que a pessoa viu: vai de volta em quem grava em cima dele. */
  versao: string;
}
/** `anotacao`: o que acabou de nascer. A loja vem já como ficou. */
export interface AnotadoNaLoja { feito: string; repetido: boolean; anotacao: string | null; loja: LojaNaTela }

export type DisseDaSaudeMental = 'sim' | 'nao' | 'nao_sei';
export const SAUDE_MENTAL: readonly { v: DisseDaSaudeMental; rotulo: string }[] = [
  { v: 'sim', rotulo: 'Está nele' },
  { v: 'nao', rotulo: 'Não está' },
  { v: 'nao_sei', rotulo: 'Não sei' },
];
export type DecisaoDoTexto = 'desistiu' | 'publicou';

/** Os limites da porta (`dto/loja.dto.ts`). */
export const LIMITES_DA_LOJA = { acao: 160, naCamara: 20 } as const;
