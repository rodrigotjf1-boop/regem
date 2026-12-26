import { ondePedirOsDados } from '@/lib/pedir-dados';
import type { PaginaPublica } from '@/lib/vagas-ficha';
import { CaminhosDosDados } from '@/components/loja/pedir-dados';

/** Por onde quem mandou a ficha pede para ver, corrigir ou apagar o que mandou. A loja sem WhatsApp nem e-mail não mostra a linha. */
export function PedirDados({ p }: { p: PaginaPublica }) {
  const onde = ondePedirOsDados(p.pedirDados?.whatsapp, p.pedirDados?.email);
  if (!onde.length) return null;
  return (
    <p className="vg-mini">
      Para ver, corrigir ou apagar a sua ficha, fale com a loja: <CaminhosDosDados onde={onde} classe="vg-link" />
    </p>
  );
}
