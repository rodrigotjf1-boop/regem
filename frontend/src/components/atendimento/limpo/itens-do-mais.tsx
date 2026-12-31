import { AtSign, ChartColumn, FlaskConical, HeartHandshake, Info, MessageCircle, MessagesSquare, ReceiptText, Route } from 'lucide-react';
import type { ChatOficialDoIfood } from '@/components/atendimento/chat-do-ifood';
import type { ItemDoMenu } from './menu';
import type { CancelamentosNoMenu } from './use-cancelamentos-para-contestar';
import type { ProblemasNoMenu } from './use-quem-teve-problema';

/** Os itens do "⋮ Mais", na ordem. Um item novo entra na lista com a contagem (`contagem`, e `alerta` se espera a pessoa). */
export function itensDoMais({
  gestao,
  comentarios,
  cancelamentos,
  problemas,
  chatIfood,
  ponte,
  aoAbrirComentarios,
  aoTestar,
  aoExplicarOChat,
  aoExplicarAPonte,
}: {
  /** Gerente e presidente (o servidor confere): comentários, teste e números. */
  gestao: boolean;
  /** `null` = sem o Instagram conectado, ou ainda não li: o item não aparece. */
  comentarios: { semResposta: number } | 'reconectar' | null;
  cancelamentos: CancelamentosNoMenu | null;
  problemas: ProblemasNoMenu | null;
  chatIfood: ChatOficialDoIfood;
  ponte: { marca: string; texto: string } | null;
  aoAbrirComentarios: () => void;
  aoTestar: () => void;
  aoExplicarOChat: () => void;
  aoExplicarAPonte: () => void;
}): ItemDoMenu[] {
  const itens: ItemDoMenu[] = [];
  if (gestao && comentarios) {
    const n = comentarios === 'reconectar' ? 0 : comentarios.semResposta;
    itens.push({
      chave: 'comentarios',
      id: 'bt-comentarios',
      rotulo: 'Comentários do Instagram',
      leitura: comentarios === 'reconectar' ? 'Comentários do Instagram: precisa reconectar' : `Comentários do Instagram: ${n} sem resposta`,
      icone: <AtSign />,
      contagem: comentarios === 'reconectar' ? 'reconectar' : n || null,
      alerta: comentarios === 'reconectar' || n > 0,
      marcas: n > 0 ? { 'data-conta-comentarios': String(n) } : undefined,
      aoTocar: aoAbrirComentarios,
    });
  }
  if (cancelamentos) {
    const { pedem, naoLeu } = cancelamentos;
    const situacao = naoLeu ? 'não consegui ler agora' : pedem === 0 ? '' : pedem === 1 ? '1 pede você' : `${pedem} pedem você`;
    itens.push({
      chave: 'cancelamentos',
      rotulo: 'Cancelamentos para contestar',
      leitura: situacao ? `Cancelamentos para contestar: ${situacao}` : undefined,
      icone: <ReceiptText />,
      contagem: naoLeu ? '!' : pedem || null,
      alerta: !naoLeu && pedem > 0,
      marcas: naoLeu || pedem > 0 ? { 'data-conta-cancelamentos': naoLeu ? '!' : String(pedem) } : undefined,
      href: '/atendimento/cancelamentos',
    });
  }
  if (problemas) {
    const { esperam, naoLeu } = problemas;
    const situacao = naoLeu ? 'não consegui ler agora' : esperam === 0 ? '' : esperam === 1 ? '1 pessoa espera a loja' : `${esperam} pessoas esperam a loja`;
    itens.push({
      chave: 'problemas',
      rotulo: 'Quem teve problema',
      leitura: situacao ? `Quem teve problema: ${situacao}` : undefined,
      icone: <HeartHandshake />,
      contagem: naoLeu ? '!' : esperam || null,
      alerta: !naoLeu && esperam > 0,
      marcas: naoLeu || esperam > 0 ? { 'data-conta-problemas': naoLeu ? '!' : String(esperam) } : undefined,
      href: '/atendimento/problemas',
    });
  }
  if (gestao) {
    itens.push(
      { chave: 'testar', id: 'bt-testar-atendente', rotulo: 'Testar o atendente', icone: <FlaskConical />, aoTocar: aoTestar },
      { chave: 'numeros', rotulo: 'Números do atendimento', icone: <ChartColumn />, href: '/atendimento/numeros' },
    );
  }
  itens.push({ chave: 'whatsapp', rotulo: 'Todas as conversas do WhatsApp', icone: <MessagesSquare />, href: '/whatsapp' });
  if (chatIfood.disponivel) {
    itens.push(
      {
        chave: 'chat-ifood',
        rotulo: chatIfood.abrindo ? 'Abrindo o chat oficial do iFood…' : chatIfood.aberto ? 'Esconder o chat oficial do iFood' : 'Chat oficial do iFood',
        icone: <MessageCircle />,
        desligado: chatIfood.abrindo,
        separador: true,
        marcas: { 'data-chat-ifood': chatIfood.aberto ? 'aberto' : 'fechado' },
        aoTocar: chatIfood.alternar,
      },
      { chave: 'como-funciona', rotulo: 'Como funciona o chat do iFood', icone: <Info />, aoTocar: aoExplicarOChat },
    );
  }
  if (ponte) {
    itens.push({ chave: 'ponte', rotulo: 'Por onde o chat passa', icone: <Route />, separador: !chatIfood.disponivel, marcas: { 'data-ponte': ponte.marca }, aoTocar: aoExplicarAPonte });
  }
  return itens;
}
