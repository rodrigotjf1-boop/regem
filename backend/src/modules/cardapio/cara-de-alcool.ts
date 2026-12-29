import { citaBebidaAlcoolica } from '../atendimento/fala-delicada';
import { bebidaAlcoolica } from '../fiscal-conferencia/fiscal-conferencia.regras';

// "ISTO PARECE TER ÁLCOOL" É UMA PERGUNTA, NUNCA UMA MARCA (fase S2 da "Segurança dos alimentos", SA-9). O nome e o código fiscal (NCM
// 2203 a 2208: a cerveja, o vinho, o vermute, as outras fermentadas, o álcool e os destilados) só servem para a tela perguntar a uma
// pessoa. Enquanto ninguém responde, o insumo e o prato seguem "não informado". Quem precisa da resposta usa a marca gravada, nunca
// estas funções.

/** O que a lista do atendimento não traz: lá o assunto é vender bebida, e aqui é também o ingrediente ("molho bourbon"). */
const OUTROS =
  /\b(?:bourbon|conhaque|brandy|sake|saque|sakerinha|vermute|vermouth|campari|aperol|spritz|mojito|negroni|sangria|clericot|soju|prosecco|lambrusco|sidra|hidromel|absinto|amarula|cointreau|jagermeister|fernet|steinhaeger|jurupinga|quentao|malzbier|marsala|molho madeira|vinho madeira|limoncello|kirsch|grappa|daiquiri|cuba libre|moscow mule|51 ice|caipi(?:rosca|roska|fruta|sake|saque|vinho|gin)s?)\b/;
/** Diz que não tem ("cerveja sem álcool", "0,0%"), ou só lembra a bebida ("vinagre de vinho", "copo para chopp"). */
const NAO_E = /\b(?:sem|zero|livre de|0) alcool\b|\balcool zero\b|\b0[,.]0+(?!\d)|\bnao alcoolic[oa]s?\b|\bvinagres?\b|\b(?:para|p\/?) (?:chopp?|cerveja|vinho)\b/;
/** "Long neck" é o tamanho da garrafa: com refrigerante no nome, não diz nada. */
const REFRIGERANTE = /\b(?:refri(?:gerante)?s?|coca|guarana|fanta|sprite|pepsi|soda|tonica|agua|suco|cha|kombucha|energetico)\b/;

const normal = (t: unknown): string =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** O nome lembra bebida alcoólica ou ingrediente com álcool? */
export function nomeComCaraDeAlcool(nome: unknown): boolean {
  const t = normal(nome);
  if (!t || NAO_E.test(t)) return false;
  if (OUTROS.test(t)) return true;
  if (!citaBebidaAlcoolica(t)) return false;
  // Sobrou só o "long neck"? Com o refrigerante no nome, é o refrigerante.
  const semTamanho = t.replace(/\blong ?necks?\b/g, ' ');
  return citaBebidaAlcoolica(semTamanho) || !REFRIGERANTE.test(semTamanho);
}

/** O que se destila e chega à loja em garrafa. Cerveja, vinho, saquê e vermute não são destilados. */
const DESTILADOS =
  /\b(?:cachacas?|aguardentes?|pinga|gins?|vodcas?|vodkas?|uisques?|whisky|whiskies|whiskeys?|scotch|bourbon|rum|runs|tequilas?|mezcal|conhaques?|cognac|brandy|grappa|bagaceira|pisco|absinto|steinhaeger|licor(?:es)?|cointreau|triple sec|amaretto|limoncello|jagermeister|sambuca|amarula|baileys|kahlua|drambuie)\b/;
/** O que leva destilado, mas não é a garrafa dele. */
const FEITO_COM = /\b(?:molhos?|caldas?|recheios?|bombo(?:m|ns)|trufas?|sorvetes?|bolos?|geleias?|essencias?|aromas?|copos?|tacas?|doses?|drinks?|drinques?|caipi\w*|tonica)\b/;

/** O nome lembra um destilado? É a pergunta que a tela faz no produto que contém álcool (mig 635). Nunca é a marca. */
export function nomeComCaraDeDestilado(nome: unknown): boolean {
  const t = normal(nome);
  return !!t && !NAO_E.test(t) && DESTILADOS.test(t) && !FEITO_COM.test(t);
}

/** Vale perguntar "contém álcool?" a uma pessoa? Pelo nome ou pelo código fiscal. O "sem álcool" escrito no nome vence o código. */
export function pareceTerAlcool(p: { nome: unknown; ncm?: string | null }): boolean {
  return nomeComCaraDeAlcool(p.nome) || (bebidaAlcoolica(p.ncm) && !NAO_E.test(normal(p.nome)));
}
