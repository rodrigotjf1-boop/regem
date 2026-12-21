// O PIN ou a senha que a pessoa ESCREVE na conversa com o Mister (ERR-1853). O PIN só se digita na página do Regem; quando ele
// vem na mensagem, o número sai ANTES de a pergunta ser gravada. Assim não fica no banco, não vai à IA (nem agora, nem como
// memória das próximas perguntas), não aparece na conversa da tela e não volta na resposta.
//
// O áudio que é só um PIN já não vira pergunta (`pareceSoUmPin`, ERR-655). Aqui entra o resto: o texto e a frase falada.

/** O que fica no lugar do número (e da senha com letras). A instrução do Mister (`mister-agente.regras.ts`) diz à IA o que isto quer dizer. */
export const SEGREDO_ESCONDIDO = '••••';

// `\b` não serve: para o JavaScript, "é" e "ã" não são letra. O limite da palavra vai por `\p{L}`.
const INICIO = '(?<![\\p{L}\\d])';
const FIM = '(?![\\p{L}\\d])';
/** 4 a 10 números, juntos ou separados por espaço, ponto ou traço ("4821", "4 8 2 1"). */
const NUMERO = '\\d(?:[ .-]?\\d){3,9}(?!\\d)';
/** A senha com letras ("Loja@2026"): 5 letras ou mais, com um número no meio. "D12" é a senha da cozinha, e fica. */
const COM_LETRAS = '(?=\\S*\\d)[^\\s"\'”’]{4,39}[^\\s"\'”’.,;:!?)]';
/** A "senha" do pedido, da cozinha ou da TV é o número que a pessoa procura, não um segredo. */
const SENHA_DE_PEDIDO = '(?:pedido|pedidos|cozinha|comanda|mesa|balc[aã]o|retirada|painel|tv|kds|cliente)';
const MEIO = `(?:\\s+(?!${SENHA_DE_PEDIDO}${FIM})[\\p{L}-]+){0,5}?`;
const LIGACAO = '\\s*(?::|=|(?:é|eh|e|era|ser[aá]|fica|ficou)(?![\\p{L}\\d]))\\s*:?\\s*(?:(?:o|a|esse|essa|este|esta)\\s+)?["\'“‘*]?';

const REGRAS: RegExp[] = [
  // "meu pin é 4821", "a senha do gerente: 123456", "minha senha nova é Loja@2026"
  new RegExp(`(${INICIO}(?:pin|senha)${FIM}${MEIO}${LIGACAO})(?:${NUMERO}|${COM_LETRAS})`, 'giu'),
  // "usa o pin 4821", "minha senha 123456" (a "senha 4821" sozinha pode ser a do pedido, e fica)
  new RegExp(`(${INICIO}(?:pin|(?:minha|nossa)\\s+senha)\\s+(?:nov[oa]\\s+)?["'“‘*]?)${NUMERO}`, 'giu'),
];
/** "4821 é o meu pin", "123456 é a senha do gerente". */
const AO_CONTRARIO = new RegExp(
  `(?<![\\p{L}\\d.,])${NUMERO}(["'”’*]?\\s*(?:é|eh|e)\\s+(?:[oa]\\s+)?(?:(?:meu|minha|nosso|nossa)\\s+)?(?:nov[oa]\\s+)?(?:pin|senha)${FIM}(?!\\s+(?:d[oae]\\s+)?${SENHA_DE_PEDIDO}${FIM}))`,
  'giu',
);

/** A mensagem com o PIN ou a senha escondidos; sem nada disso, a mensagem como veio. */
export function esconderSegredoDito(texto: unknown): string {
  let t = String(texto ?? '');
  for (const r of REGRAS) t = t.replace(r, `$1${SEGREDO_ESCONDIDO}`);
  return t.replace(AO_CONTRARIO, `${SEGREDO_ESCONDIDO}$1`);
}

/**
 * A mensagem é SÓ um número do tamanho de um PIN? Sozinha não diz nada (pode ser o número de um pedido); com um pedido de
 * autorização esperando o PIN desta pessoa, é o PIN digitado no lugar errado — quem confere isso é a fila, ao gravar.
 */
export const soUmNumeroDePin = (texto: unknown): boolean => /^\s*\d(?:[ .-]?\d){3,7}\s*[.!]?\s*$/.test(String(texto ?? ''));
