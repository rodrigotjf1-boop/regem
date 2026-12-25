import Link from 'next/link';
import type { ContadorDaEmpresa } from '@/lib/conferencia-fiscal';
import { Faixa } from './faixa';

/** Quem recebe a lista: o contador do cadastro da empresa, o mesmo do fechamento do ponto. Sem ele, onde cadastrar. */
export function QuemEOContador({ contador }: { contador: Pick<ContadorDaEmpresa, 'nome' | 'temWhatsapp' | 'onde'> | null }) {
  if (!contador) return null;
  if (contador.nome)
    return (
      <p>
        <b>Para:</b> {contador.nome}
        {!contador.temWhatsapp && ' — sem telefone no cadastro: no WhatsApp, você escolhe a conversa'}
      </p>
    );
  return (
    <Faixa tom="info" titulo="O contador ainda não está no cadastro" texto="Você pode mandar assim mesmo: no WhatsApp, você escolhe a conversa.">
      {contador.onde && (
        <span className="mt-1 block">
          Para o Regem guardar o nome e o telefone dele:{' '}
          <Link href={contador.onde.rota} className="rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {contador.onde.texto}
          </Link>
          .
        </span>
      )}
    </Faixa>
  );
}
