import type { LucideIcon } from 'lucide-react';
import { Camera, Headset, MessageCircle, MessagesSquare, MonitorSmartphone } from 'lucide-react';
import { RegemMark } from '@/components/brand/regem-mark';
import { cn } from '@/lib/utils';

/** Os mesmos arquivos do painel do Delivery. */
const ARQUIVO: Record<string, string> = {
  ifood: '/integracoes/ifood.png',
  '99food': '/integracoes/99food.png',
  anotaai: '/integracoes/anotaai.png',
  cardapio_web: '/integracoes/cardapio-web.png',
  keeta: '/integracoes/keeta.png',
  rappi: '/integracoes/rappi.jpg',
};

/** Sem pedido, o que se sabe é por onde a pessoa escreveu: a cor do canal com um desenho. */
const DESENHO: Record<string, { Icone: LucideIcon; cor: string }> = {
  whatsapp: { Icone: MessageCircle, cor: 'bg-[#0B6E3A] text-white' },
  instagram: { Icone: Camera, cor: 'bg-[#B02E7A] text-white' },
  messenger: { Icone: MessagesSquare, cor: 'bg-[#0866FF] text-white' },
  totem: { Icone: MonitorSmartphone, cor: 'bg-[#0F2230] text-white' },
};

/** O logotipo de onde veio o pedido. Enfeite: o nome da origem vai sempre escrito ao lado. */
export function LogoDaOrigem({ origem, className }: { origem: string | null | undefined; className?: string }) {
  const canal = origem ?? '';
  const caixa = cn('h-10 w-10 flex-none overflow-hidden rounded-lg', className);
  if (canal === 'cardapio') {
    return (
      <span aria-hidden="true" data-logo={canal} className={cn(caixa, 'grid place-items-center bg-[#0F2230] text-white')}>
        <RegemMark className="h-[82%] w-[82%]" />
      </span>
    );
  }
  if (ARQUIVO[canal]) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={ARQUIVO[canal]} alt="" data-logo={canal} className={cn(caixa, 'object-cover')} />;
  }
  const { Icone, cor } = DESENHO[canal] ?? { Icone: Headset, cor: 'bg-secondary text-foreground' };
  return (
    <span aria-hidden="true" data-logo={canal || 'sem-canal'} className={cn(caixa, 'grid place-items-center', cor)}>
      <Icone className="h-1/2 w-1/2" />
    </span>
  );
}
