/** O lado direito quando não há o que abrir. Não ter lido nunca vira "não tem ninguém". */
export function NadaAberto({ naConversa, lida, erro }: { naConversa: boolean; lida: boolean; erro: boolean }) {
  const oQueDizer = lida
    ? naConversa
      ? 'Quando alguém escrever no chat do iFood ou da 99, a conversa abre aqui.'
      : 'Quando chegar um caso, ele abre aqui.'
    : erro
      ? `Não consegui ler ${naConversa ? 'as conversas' : 'a fila'} agora.`
      : 'Carregando…';
  return <p className="grid min-w-0 flex-1 place-items-center px-6 py-10 text-center text-sm text-secondary-foreground">{oQueDizer}</p>;
}
