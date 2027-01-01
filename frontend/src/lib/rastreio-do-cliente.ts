/**
 * O que a página do rastreio do cliente (`/r/…`) diz sobre o mapa (pedido do dono, 07/12/2026 — o pedido nº 22 saiu sem
 * entregador no app e a página dizia "assim que o entregador sair… você o verá se movendo aqui", com só a casa no mapa).
 * A posição ao vivo só existe com o entregador no app da loja e o GPS dos últimos 10 minutos (`rastreioPublico`); a rota
 * pelas ruas, só com o pedido a caminho e essa posição. Sem ela, a página diz o que se sabe, sem prometer o que não vai
 * aparecer.
 *
 * A VEZ DO CLIENTE (pedido do dono, 07/12/2026): com outra entrega do entregador antes desta, o servidor manda `naVez = false`
 * e nada dele (posição, rota, previsão). A página diz só que o pedido está na rua e que o mapa mostra o entregador quando ele
 * estiver vindo até o cliente — nunca as paradas nem quantas entregas há antes.
 *
 * SEM O SINAL DO ENTREGADOR (25/12/2026, ERR-1950): o servidor diz se o celular dele está mandando a posição agora (`aoVivo`). Sem
 * isso — ele não usa o app da loja, ou está sem sinal —, a página não promete o entregador no mapa, nem agora nem depois.
 */
export type MapaDoRastreio = {
  status: string;
  loja?: { lat: number; lng: number } | null;
  destino?: { lat: number; lng: number } | null;
  /** `aoVivo` false = o celular dele não está mandando a posição. Ausente (servidor antigo) = como antes. */
  entregador?: { pos: { lat: number; lng: number } | null; nome: string | null; aoVivo?: boolean } | null;
  /** false = na rua, mas o entregador ainda não vem até este endereço. Ausente (servidor antigo) = como antes. */
  naVez?: boolean;
  /** O entregador de fora não conseguiu entregar: o pedido está voltando, ou já está na loja. Ausente em todos os outros. */
  volta?: { naLoja: boolean };
};

/**
 * QUEM TRAZ É UM ENTREGADOR DE FORA (mig 656): o do serviço de entrega que a loja chamou. A posição dele está na página do serviço, nunca no
 * nosso mapa; aqui se diz de onde ele é, a hora prevista e o que ele pede na porta.
 */
export type DeForaNoRastreio = { servico: string; nome: string | null; chegaEm: string | null; url: string | null };
export function textoDoDeFora(f: DeForaNoRastreio, hora: (iso: string) => string): string {
  // Os 4 números são do iFood: a Lalamove não pede nada na porta.
  const ifood = f.servico === 'iFood';
  return [
    `Quem traz é ${f.nome ? `${f.nome}, ` : 'um '}entregador parceiro ${f.servico === 'Lalamove' ? 'da' : 'do'} ${f.servico}.`,
    f.chegaEm ? `Deve chegar por volta das ${hora(f.chegaEm)}.` : '',
    ifood ? 'Na porta, ele pede os 4 últimos números do seu telefone.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}
/** O endereço da página do serviço, só quando é um endereço seguro de verdade. */
export const mapaDoServico = (f: DeForaNoRastreio): string | null => (f.url && /^https:\/\/[^\s]+$/.test(f.url) ? f.url : null);

/** O texto do pedido na rua esperando a vez do cliente (o mesmo do aviso de "saiu" que o cliente recebeu). */
export const TEXTO_ESPERANDO_A_VEZ =
  'O entregador já está na rua com o seu pedido. Quando ele estiver vindo até você, o mapa mostra onde ele está.';

/** O mesmo, com o entregador que não está mandando a posição: só o que se sabe. */
export const TEXTO_ESPERANDO_SEM_SINAL = 'O entregador já está na rua com o seu pedido.';

/** O pedido que voltou: o que houve e com quem falar. Sem hora nem promessa: quem combina a nova entrega é a loja. */
export const textoDaVolta = (v: { naLoja: boolean }): string =>
  `O entregador não conseguiu entregar ${v.naLoja ? 'e o seu pedido voltou para a loja' : 'e está levando o seu pedido de volta para a loja'}. Fale com a loja para combinar a nova entrega.`;

/** O que está no mapa: só os marcadores que aparecem agora. */
export function legendaDoMapa(d: MapaDoRastreio): string {
  return [d.loja && '🏪 Loja', d.destino && '🏠 Seu endereço', d.entregador?.pos && '🛵 Entregador']
    .filter(Boolean)
    .join(' · ');
}

/** O texto embaixo do mapa. */
export function textoDoMapa(d: MapaDoRastreio): string {
  if (d.volta) return 'Quando o pedido sair de novo, você acompanha por aqui.';
  const semSinal = d.entregador?.aoVivo === false;
  if (d.status === 'despachado' && d.naVez === false) return semSinal ? TEXTO_ESPERANDO_SEM_SINAL : TEXTO_ESPERANDO_A_VEZ;
  if (d.entregador?.pos)
    return `${d.entregador.nome ? `${d.entregador.nome} está` : 'O entregador está'} a caminho — a posição atualiza sozinha.`;
  if (d.status === 'despachado')
    return d.entregador && !semSinal
      ? 'O entregador já saiu — a posição dele aparece aqui assim que o celular dele mandar o sinal.'
      : 'Seu pedido saiu para entrega e está a caminho.';
  return 'Quando o pedido sair para entrega, você acompanha por aqui.';
}
