// O QUE O FORNECEDOR ESCREVE É DADO (CF-9): aparece como texto e não muda nada. O que costuma vir antes de um golpe ganha um aviso ao lado,
// por regra fixa, sem IA. É aviso para a pessoa, e não uma trava: quem paga segue o cadastro do fornecedor, que só muda com o PIN.

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const CONTATO = '(numero|telefone|celular|whats\\w*|zap\\w*|e-?mail|contato)';
const MUDOU = '(novo|nova|outro|outra|mudou|mudei|mudamos|troquei|trocou|trocamos)';
const PERTO = '[^.!?\\n]{0,30}';

const REGRAS: readonly (readonly [RegExp, string])[] = [
  [
    /\bpix\b|\bchave\b|\b(conta|boleto|agencia) (nova|novo|corrente|bancaria)\b|\b(nova|novo|outra|outro) (conta|boleto|agencia)\b|\bdados bancarios\b/,
    'Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.',
  ],
  [
    // O endereço de e-mail não é um link: o que vem depois de "@" não conta.
    /https?:\/\/|\bwww\.|(?<![@\w.-])[\w-]+(\.[\w-]+)*\.(com|net|org|info|link|shop|site|online|app|store|me|ly|io|co|br)\b(?!@)/,
    'Tem um link. Não abra antes de ligar para ele.',
  ],
  [
    new RegExp(`\\b${MUDOU}\\b${PERTO}\\b${CONTATO}\\b|\\b${CONTATO}\\b${PERTO}\\b${MUDOU}\\b`),
    'Ele fala de contato novo. O cadastro só muda com você: ligue antes, no número que você já tinha.',
  ],
];

export function alertasDoTexto(texto: string): string[] {
  const t = simples(texto);
  return REGRAS.filter(([r]) => r.test(t)).map(([, aviso]) => aviso);
}
