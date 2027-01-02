import { AVISO_EM_PARTE, linkParaConfirmar, tituloEmParte } from './bairro-em-parte';
import { Ic } from './partes';
import type { Cardapio } from './use-cardapio';

/** O aviso do bairro atendido só em parte: no endereço, no pagamento e no "Revisar" do pedido expresso — sempre antes de pagar. */
export function AvisoBairroEmParte({ c }: { c: Cardapio }) {
  const b = c.bairroEmParte;
  if (!b) return null;
  const link = linkParaConfirmar(c.loja?.whatsapp, b, c.chk.rua, c.chk.numero);
  return (
    <div className="p-aviso p-aviso-0" role="status" data-bairro-em-parte>
      <Ic n="pin" s={18} />
      <div>
        <b>{tituloEmParte(b)}</b>
        <span>{AVISO_EM_PARTE}</span>
        {link && (
          <a className="flex min-h-8 items-center text-[13px] font-semibold underline underline-offset-2" href={link} target="_blank" rel="noreferrer">
            Confirmar pelo WhatsApp
          </a>
        )}
      </div>
    </div>
  );
}
