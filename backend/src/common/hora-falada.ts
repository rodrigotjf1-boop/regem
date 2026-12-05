// A HORA COMO SE FALA, para a VOZ (ERR-1461). O motor de voz (o Gemini TTS pelo DMS Graph) decide sozinho como ler "00:30" e
// "00h". No teste do dono de 05/12/2026, a cliente perguntou por áudio se a entrega ia até 00h30; o atendente escreveu
// "00:30" nas três respostas, mas a voz disse "meia-noite" — e a resposta em áudio era tudo o que a cliente recebia. A hora
// vai à voz já escrita por extenso, pelo CÓDIGO: "meia-noite e meia", "sete da noite", "duas e meia da madrugada", com o
// artigo certo ("à meia-noite", "ao meio-dia", "da uma da madrugada"). Mesma família do ERR-684 ("1x Número 07"): o texto que
// vira voz passa por uma limpeza que conhece o jeito de escrever do produto. Função pura; só a voz usa (o texto escrito não muda).

const HORAS = ['meia-noite', 'uma', 'duas', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'meio-dia'];
const UNIDADES = [
  'zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove',
  'dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove',
];
const DEZENAS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta'];

const minutoDito = (m: number) => (m < 20 ? UNIDADES[m] : `${DEZENAS[Math.floor(m / 10)]}${m % 10 ? ` e ${UNIDADES[m % 10]}` : ''}`);

/**
 * A hora (0–23) e o minuto (0–59) como se falam: "meia-noite e meia", "meio-dia", "uma da madrugada", "sete e quinze da
 * noite", "seis e quarenta e cinco da manhã". O período tira a dúvida (a "uma" da madrugada × a da tarde): madrugada até as 5,
 * manhã até as 11, tarde até as 18, noite das 19 às 23.
 */
export function horaFalada(h: number, m: number): string {
  const nome = h === 0 ? HORAS[0] : h === 12 ? HORAS[12] : HORAS[h % 12];
  const min = m === 0 ? '' : m === 30 ? ' e meia' : ` e ${minutoDito(m)}`;
  const periodo = h === 0 || h === 12 ? '' : h < 6 ? ' da madrugada' : h < 12 ? ' da manhã' : h < 19 ? ' da tarde' : ' da noite';
  return `${nome}${min}${periodo}`;
}

// "às 00:30" → "à meia-noite e meia"; "às 12:00" → "ao meio-dia"; "das 01:00" → "da uma da madrugada" (a crase e o artigo no
// singular: meia-noite e a "uma" são femininos; meio-dia, masculino).
const NO_FEMININO: Record<string, string> = { às: 'à', as: 'a', das: 'da', pelas: 'pela', nas: 'na' };
const NO_MASCULINO: Record<string, string> = { às: 'ao', as: 'o', das: 'do', pelas: 'pelo', nas: 'no' };

function comArtigo(artigo: string | undefined, h: number, dita: string): string {
  if (!artigo) return dita;
  const chave = artigo.toLowerCase();
  const tabela = h === 12 ? NO_MASCULINO : h === 0 || h === 1 || h === 13 ? NO_FEMININO : null;
  const novo = tabela?.[chave] ?? chave;
  const escrito = artigo[0] !== artigo[0].toLowerCase() ? `${novo[0].toUpperCase()}${novo.slice(1)}` : novo;
  return `${escrito} ${dita}`;
}

// "19:00", "00:30", "7:15", com "h"/"hs"/"horas" colado ou não: sempre hora do relógio — menos quando vem "min"/"seg" depois
// (duração: "12:30 min"). O artigo antes ("às", "das"…) entra no trecho para ganhar a forma certa.
const RE_HH_MM =
  /(^|[^\p{L}\d:,./])(?:(às|as|das|pelas|nas)\s+)?([01]?\d|2[0-3]):([0-5]\d)(?:\s?(?:hs|hrs?|horas?|h)(?![\p{L}\d]))?(?![\p{L}\d:])(?!\s?(?:min|minutos?|seg|segundos?)(?![\p{L}]))/giu;
// "20h", "0h30", "00h", "7h30min": "1h"/"2h" também é DURAÇÃO ("chega em até 1h"), então só vira hora com o artigo antes
// ("às 20h", "das 19h às 2h") — menos a meia-noite ("00h", "0h30"), que nunca é duração.
const RE_H = /(^|[^\p{L}\d:,./])(?:(às|as|das|pelas|nas)\s+)?(\d{1,2})\s?(?:hs|hrs?|h)(?:\s?([0-5]\d)(?:\s?min)?)?(?![\p{L}\d])/giu;

/** O texto com cada hora escrita como se fala (só para a voz). Sem hora, o texto volta igual. */
export function horasFaladas(texto: string): string {
  return String(texto ?? '')
    .replace(RE_HH_MM, (_t, antes: string, artigo: string | undefined, hh: string, mm: string) => {
      const h = Number(hh);
      return `${antes}${comArtigo(artigo, h, horaFalada(h, Number(mm)))}`;
    })
    .replace(RE_H, (t, antes: string, artigo: string | undefined, hh: string, mm: string | undefined) => {
      const h = Number(hh);
      if (h > 23 || (!artigo && h !== 0)) return t;
      return `${antes}${comArtigo(artigo, h, horaFalada(h, Number(mm ?? 0)))}`;
    });
}
