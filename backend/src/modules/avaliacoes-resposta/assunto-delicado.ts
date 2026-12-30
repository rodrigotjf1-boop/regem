import { citaBebidaAlcoolica, falaDelicada, type FalaDelicada } from '../atendimento/fala-delicada';

// O ASSUNTO QUE NÃO GANHA RESPOSTA PRONTA: saúde, menor de idade com bebida e dados pessoais. A régua da conversa (`fala-delicada.ts`) é
// estreita de propósito: lá, a fala que entra por engano tira o robô da conversa. Numa avaliação é o contrário: a que escapa ganha um texto
// pronto sobre um assunto sério, à vista de todos; a que entra por engano só deixa a pessoa escrever sozinha. Por isso valem aqui também o que
// se conta depois ("venderam cerveja para o meu filho") e o que aconteceu com outra pessoa ("todo mundo ficou doente").

const normal = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');

const SAUDE = /\b(?:passar(?:em|mos)? (?:muito )?mal|fic(?:ou|amos|aram|ar) (?:muito |bem |todos |todas )?doentes?|fiquei (?:muito |bem )?doente|vomitar)\b(?! de (?:fome|rir|calor|raiva))/;

const IDADE = '(?:[5-9]|1[0-7]|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete)';
const MENOR = new RegExp(
  `\\b(?:menor(?:es)? de idade|de menor|menor(?:es)? de (?:18|dezoito)|adolescentes?|(?:(?:filh|sobrinh|net|menin|garot|prim)[oa]s?|irma[os]?s?)\\b[^.?!]{0,30}\\b(?:de|tem|com) (?:so |apenas )?${IDADE} anos)\\b`,
);
/** "Fui com o meu filho de 10 anos, e a cerveja estava quente" não é da bebida do menino: o que conta é vender, servir, comprar ou beber. */
const VENDEU_OU_BEBEU = /\b(?:vend(?:e|em|eu|eram|endo|er|ida)|serv(?:e|em|iu|iram|indo|ir|ida)|entreg(?:a|am|ou|aram|ando|ar)|deram|deu|compr(?:a|am|ou|aram|ando|ar)|beb(?:e|em|eu|eram|endo|er)|tom(?:a|am|ou|aram|ando|ar)|busc(?:a|ou|ar)|peg(?:a|ou|ar))\b/;

export function delicadaNaAvaliacao(texto: string | null): FalaDelicada | null {
  const daConversa = falaDelicada(texto ?? '');
  if (daConversa || !texto) return daConversa;
  const t = normal(texto);
  if (SAUDE.test(t)) return 'saude';
  return citaBebidaAlcoolica(texto) && MENOR.test(t) && VENDEU_OU_BEBEU.test(t) ? 'menor' : null;
}
