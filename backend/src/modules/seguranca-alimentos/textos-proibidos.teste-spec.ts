// O QUE NENHUM TEXTO DA "SEGURANÇA DOS ALIMENTOS" DIZ: que a comida é segura ou que se pode usar, que "não contém", de quem foi a culpa,
// que se estenda a validade, que se tome um remédio, que se ofereça dinheiro. Só para teste: as specs varrem os textos fixos com isto.

export interface Proibido {
  porque: string;
  onde: RegExp;
}
/** A palavra inteira. O `\b` do JavaScript não conhece o acento: com ele, "é seguro" passava. `L` é uma letra qualquer. */
const palavra = (trecho: string): RegExp => new RegExp(`(?<!\\p{L})(?:${trecho.replace(/L\+/g, '\\p{L}+')})(?!\\p{L})`, 'iu');

export const PROIBIDOS: readonly Proibido[] = [
  { porque: 'diz que é seguro', onde: palavra('(?:é|está|estão|são|era|eram|estava|fica|ficam|continua|continuam|parece|parecem)\\s+(?:\\S+\\s+)?segur[oa]s?') },
  { porque: 'diz que é seguro', onde: palavra('(?:sem|não\\s+(?:há|tem|oferece))\\s+(?:nenhum\\s+)?(?:risco|perigo)') },
  { porque: 'manda usar', onde: palavra('(?:pode|podem|podemos)\\s+(?:comer|consumir|servir|usar|vender|aproveitar)') },
  { porque: 'manda usar', onde: palavra('(?:própri[oa]s?|liberad[oa]s?|bo[mn]s?|boas?)\\s+para\\s+(?:o\\s+)?(?:consumo|uso|comer|servir)') },
  { porque: 'diz que não contém', onde: palavra('não\\s+(?:contém|contêm|leva\\s+(?:glúten|leite|ovo|amendoim|álcool))') },
  { porque: 'diz de quem foi a culpa', onde: palavra('culpa|culpad[oa]s?') },
  { porque: 'diz de quem foi a culpa', onde: palavra('(?:foi|não\\s+foi|pode\\s+ter\\s+sido|deve\\s+ter\\s+sido)\\s+(?:a|o)\\s+(?:noss[ao]\\s+)?(?:comida|lanche|prato|hambúrguer|cozinha)') },
  { porque: 'oferece dinheiro ou prêmio', onde: palavra('reembolsL+|indenizL+|estornL+|ressarcL+|brindes?|cupo(?:m|ns)|descontos?|cashback|cortesia') },
  { porque: 'dá conselho de remédio', onde: palavra('tome|tomar|beba|remédios?|medicamentos?|antibióticos?|soro') },
  { porque: 'estende a validade', onde: palavra('(?:estendL+|prorrogL+|aumentL+|renovL+|esticar?)\\s+(?:a\\s+|o\\s+)?(?:validade|vencimento)') },
  { porque: 'manda jogar fora', onde: palavra('jogue|jogar|joguem|descarte|descartem') },
];

/** Os motivos por que o texto não pode sair; vazio quando está limpo. */
export const oQueNaoPodeDizer = (texto: string): string[] => PROIBIDOS.filter((p) => p.onde.test(texto)).map((p) => `${p.porque}: "${p.onde.exec(texto)?.[0]}"`);

const EXCECOES: readonly { trecho: RegExp; porque: string }[] = [
  { trecho: /não diz que foi nem que não foi a (?:nossa )?comida/i, porque: 'é o aviso de que o texto não diz isso' },
  { trecho: /Configurações › Impressoras e cupons/, porque: 'é o nome da tela, no menu' },
];
/** O texto sem os trechos que precisam da palavra. */
export const semAsExcecoes = (texto: string): string => EXCECOES.reduce((t, e) => t.replace(e.trecho, ' '), texto);

/** Os textos entre aspas de um arquivo de código (linha a linha), sem os comentários. */
export function textosDoCodigo(fonte: string): { linha: number; texto: string }[] {
  const saida: { linha: number; texto: string }[] = [];
  const semBloco = fonte.replace(/\/\*[\s\S]*?\*\//g, (b) => b.replace(/[^\n]/g, ' '));
  semBloco.split(/\r?\n/).forEach((l, i) => {
    const codigo = l.replace(/(^|\s)\/\/.*$/, '');
    for (const m of codigo.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`|>([^<>{}]*[a-zà-ú][^<>{}]*)</g)) {
      const texto = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
      // Um texto de verdade tem espaço; nome de coluna, caminho e classe não interessam.
      if (/\s/.test(texto)) saida.push({ linha: i + 1, texto });
    }
  });
  return saida;
}
