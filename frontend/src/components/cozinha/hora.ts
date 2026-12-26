import { agoraDoServidor } from '@/lib/api-cozinha';
import { agoraNaLoja } from '@/lib/hoje-na-loja';

// A HORA NAS TELAS DA COZINHA: sempre a do relógio da loja, pelo relógio deste aparelho já acertado pelo do servidor. As frases que vêm do
// servidor já trazem a hora escrita; estas são só as que a tela diz antes de ele responder.

const naLoja = (ms: number, fuso: string): string => agoraNaLoja(new Date(ms), fuso);

/** "10:41". */
export const horaDe = (ms: number, fuso: string): string => naLoja(ms, fuso).slice(11);

/** "às 10:41"; de outro dia, "em 18/01, às 22:50". */
export function quandoDe(ms: number, fuso: string): string {
  const [dia, hora] = naLoja(ms, fuso).split('T');
  return dia === naLoja(agoraDoServidor(), fuso).slice(0, 10) ? `às ${hora}` : `em ${dia.slice(8, 10)}/${dia.slice(5, 7)}, às ${hora}`;
}

/** A hora de medir de novo, contada de agora: "11:11". */
export const deNovoAs = (minutos: number, fuso: string): string => horaDe(agoraDoServidor() + minutos * 60_000, fuso);
