/**
 * "Corrigir" dentro do balão do atendente virtual (gerente e presidente ensinam) — ou o aviso de que já foi corrigida. A cor é a do balão: a fala que
 * não saiu fica no branco.
 */
export function CorrigirNaBolha({ corrigida, aoCorrigir }: { corrigida: boolean; aoCorrigir: () => void }) {
  if (corrigida) return <span className="block pt-0.5 text-right text-xs font-semibold">✏️ Corrigida — o atendente já usa a resposta nova</span>;
  return (
    <button
      type="button"
      onClick={aoCorrigir}
      className="-mx-2 -mb-1.5 flex min-h-11 items-center rounded-md px-2 text-xs font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current lg:min-h-8"
    >
      Corrigir
    </button>
  );
}
