import { FotoDoCaso } from '@/components/atendimento/foto-do-caso';
import { fraseDoRoboNoCaso, type CasoDaFila } from '@/lib/atendimento';
import { OQueOClientePrecisa } from './o-que-o-cliente-precisa';
import type { RegrasDoCaso } from './regras-do-caso';

/** O lugar da conversa quando o caso não tem uma (ou ela não é de quem está na tela): o que o cliente precisa, sem abrir gaveta. */
export function SemConversa({ caso: c, regras: r }: { caso: CasoDaFila; regras: RegrasDoCaso }) {
  return (
    <div className="min-w-0 flex-none space-y-4 px-3 py-4 empty:hidden sm:px-5">
      {!r.naPlataforma && <OQueOClientePrecisa caso={c} />}
      {!r.naPlataforma && <FotoDoCaso foto={c.detalhe?.foto} />}
      {r.noWhatsapp && r.aberto && (
        <section className="rounded-lg border border-border p-3 text-sm">
          <h4 className="mb-1 font-display text-sm font-bold">Conversa no WhatsApp</h4>
          <p className="text-secondary-foreground">Quem responde pelo WhatsApp é a gerência ou a supervisão.</p>
          <p className="mt-1 break-words text-xs text-secondary-foreground">{fraseDoRoboNoCaso(c)}</p>
        </section>
      )}
    </div>
  );
}
