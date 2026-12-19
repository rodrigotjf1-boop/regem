'use client';

import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { cn } from '@/lib/utils';

// A VAGA ABERTA NA ESCALA (frente 3 da contratação, fases 6 e 7; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Convocação", seção 1, linhas 3753–3795): o turno sem pessoa ganha "Oferecer aos intermitentes"; o turno oferecido
// mostra "Oferecido em seg., 18/01 · 1 pode · 0 não pode · 0 sem resposta" e, quando alguém disse que pode, "Convocar". As
// contagens descem à loja com a Escala (a 588 desce) e aparecem para todos; os botões, só para quem oferece e convoca
// (presidente e gerente com "Admissões", o módulo ligado) e só na NUVEM — no servidor da loja eles somem (V1, V37).
//
// Duas formas: a de lista (o celular), com os botões inteiros, e a compacta (a célula estreita da grade da semana), com o
// texto curto e o nome inteiro no rótulo do botão — nenhum dos dois rola de lado (V45).

export type OfertaDaVaga = { id: string; em: string | null; avisados: number; pode: number; naoPode: number };

const FUSO = 'America/Sao_Paulo';

/** "hoje" ou "em seg., 18/01" — o dia da oferta no fuso da operação. */
function quando(em: string | null): string {
  if (!em) return '';
  const d = new Date(em);
  if (Number.isNaN(d.getTime())) return '';
  if (d.toLocaleDateString('en-CA', { timeZone: FUSO }) === hojeNaLoja()) return 'hoje';
  const semana = d.toLocaleDateString('pt-BR', { weekday: 'short', timeZone: FUSO });
  const dm = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO });
  return `em ${semana.endsWith('.') ? semana : `${semana}.`}, ${dm}`;
}

function Ficha({ tom, children }: { tom: 'ouro' | 'ok' | 'neutro'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center whitespace-normal break-words rounded-full px-2 py-0.5 text-[11px] font-bold leading-tight',
        tom === 'ouro' ? 'bg-primary/15 text-foreground' : tom === 'ok' ? 'bg-ok/15 text-foreground' : 'bg-secondary text-secondary-foreground',
      )}
    >
      {children}
    </span>
  );
}

/** As contagens do turno oferecido (A:51, A:60). */
export function ContagensDaOferta({ oferta, compacta = false }: { oferta: OfertaDaVaga; compacta?: boolean }) {
  const semResposta = Math.max(0, oferta.avisados - oferta.pode - oferta.naoPode);
  const q = quando(oferta.em);
  if (compacta)
    return (
      <span className="block break-words text-[10px] font-semibold leading-tight text-foreground">
        Oferecido · {oferta.pode} pode
      </span>
    );
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      <Ficha tom="ouro">Oferecido {q}</Ficha>
      <Ficha tom={oferta.pode > 0 ? 'ok' : 'neutro'}>{oferta.pode} pode</Ficha>
      <Ficha tom="neutro">{oferta.naoPode} não pode</Ficha>
      <Ficha tom="neutro">{semResposta} sem resposta</Ficha>
    </span>
  );
}

/**
 * As ações da vaga aberta: "Oferecer aos intermitentes" (sem oferta) ou "Convocar" (oferecida, com alguém que pode). O clique
 * não abre o "alocar" da célula (`stopPropagation`).
 */
export function AcoesDaVaga({
  oferta,
  quem,
  compacta = false,
  aoOferecer,
  aoConvocar,
}: {
  oferta: OfertaDaVaga | null | undefined;
  /** "a vaga AT2 de sáb., 23/01" — o nome inteiro do botão para o leitor de tela. */
  quem: string;
  compacta?: boolean;
  aoOferecer: () => void;
  aoConvocar: () => void;
}) {
  const parar = (f: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    f();
  };
  const classe = compacta
    ? 'mt-1 block w-full min-w-0 whitespace-normal break-words rounded border border-border bg-card px-1 py-0.5 text-left text-[10px] font-semibold leading-tight hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
    : 'mt-1.5 inline-flex min-h-9 max-w-full items-center whitespace-normal break-words rounded-md border px-3 py-1 text-left text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  if (!oferta)
    return (
      <button type="button" className={cn(classe, !compacta && 'border-input bg-card hover:bg-secondary')} onClick={parar(aoOferecer)} aria-label={`Oferecer aos intermitentes ${quem}`}>
        {compacta ? 'Oferecer' : 'Oferecer aos intermitentes'}
      </button>
    );
  if (oferta.pode <= 0) return null;
  return (
    <button
      type="button"
      className={cn(classe, !compacta && 'border-primary bg-primary text-primary-foreground hover:bg-primary/90')}
      onClick={parar(aoConvocar)}
      aria-label={`Convocar para ${quem}`}
    >
      Convocar
    </button>
  );
}
