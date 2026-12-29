'use client';

import { Falhou } from '@/components/financeiro/contas/leitura';
import { Carregando } from '@/components/manutencao/pecas';
import type { Ajuste, GrupoDeAjustes } from '@/components/ui/ajustes';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { apiManutencaoNuvem as api, NA_LOJA } from '@/lib/api-manutencao-nuvem';
import type { AjustesDaNuvemNaTela } from '@/lib/manutencao-nuvem';
import { useDaNuvem } from './pecas';

// OS AJUSTES QUE SÃO SÓ DA NUVEM em Configurações › Manutenção (protótipo `mockups/regem-manutencao-preventiva.html`, a aba "Ajustes"): a conta, os
// orçamentos e a queda de luz. A tela mostra os dois lados juntos, numa barra só; cada um se salva no lugar dele, e a recusa de um não perde o
// que a pessoa mexeu no outro.

export function useAjustesDaNuvem(lojaId: string, vez: number) {
  const { l, carregar, aceitar } = useDaNuvem(() => api.ajustes(lojaId || null), vez, 'Não consegui ler os ajustes dos orçamentos e da queda de luz agora.');
  return { l, carregar, aceitar };
}
export type LeituraDosAjustes = ReturnType<typeof useAjustesDaNuvem>;

/** O que esta loja tem na nuvem; nulo = ainda não chegou, falhou, ou é o servidor da loja. */
export const daLoja = ({ l }: LeituraDosAjustes, lojaId: string): AjustesDaNuvemNaTela | null => (l.tipo === 'ok' && l.v?.loja?.id === lojaId && !!l.v.ajustes ? l.v : null);

/** Quando essa parte não está na tela, por quê. Os outros ajustes continuam valendo. */
export function FaltaDaNuvem({ n, lojaId }: { n: LeituraDosAjustes; lojaId: string }) {
  if (NA_LOJA)
    return (
      <p className={`break-words text-sm ${texto2}`}>
        Os ajustes dos orçamentos, da conta &quot;Consertar ou trocar?&quot; e da queda de luz ficam no Regem na nuvem. Abra esta mesma tela por lá.
      </p>
    );
  if (n.l.tipo === 'lendo') return <Carregando texto="Carregando os ajustes dos orçamentos e da queda de luz…" linhas={2} />;
  const falha = n.l.tipo === 'erro' ? n.l.msg : daLoja(n, lojaId) ? '' : (n.l.velha ?? '');
  if (!falha) return null;
  return (
    <Card className="p-4">
      <Falhou msg={`${falha} Os outros ajustes continuam aqui.`} tentar={n.carregar} />
    </Card>
  );
}

const opcoes = <T extends string | number>(lista: readonly { id: T; nome: string }[]) => lista.map((o) => ({ v: String(o.id), rotulo: o.nome }));

/** "Mostrar a conta quando os consertos passarem de", que entra no grupo "Quanto custou", antes de quem vê o valor. */
export const ajusteDaConta = (d: AjustesDaNuvemNaTela): Ajuste => ({
  id: 'limitePct',
  rotulo: 'Mostrar a conta quando os consertos passarem de',
  ajuda: 'Os consertos de 2 anos e o orçamento de agora, contra o preço de um novo que você informou. Eu mostro a conta; a decisão é sua.',
  palavras: 'consertar trocar metade porcentagem',
  tipo: 'selecao',
  opcoes: opcoes(d.opcoes.limites),
});

export const gruposDaNuvem = (d: AjustesDaNuvemNaTela): GrupoDeAjustes[] => [
  {
    titulo: 'Pedir orçamento',
    ...(d.comprasLigada ? {} : { nota: 'O envio pelo Regem ainda não está ligado nesta empresa: eu mostro o texto para copiar, e quem manda é você.' }),
    itens: [
      {
        id: 'quemManda',
        rotulo: 'Quem manda o pedido de orçamento',
        ajuda: 'Sempre com "enviar" e o número. Para contato novo ou para mais de uma empresa, também com o PIN.',
        palavras: 'gerente presidente empresa mensagem',
        tipo: 'selecao',
        opcoes: opcoes(d.opcoes.quemManda),
      },
      {
        id: 'quantasEmpresas',
        rotulo: 'Quantas empresas de cada vez',
        ajuda: 'As respostas aparecem lado a lado, com o preço, o dia e o que inclui.',
        tipo: 'selecao',
        opcoes: opcoes(d.opcoes.empresas),
      },
    ],
  },
  {
    titulo: 'Queda de luz',
    itens: [
      {
        id: 'perguntaQueda',
        rotulo: 'Perguntar se algum aparelho parou',
        ajuda: 'Quando o servidor da loja ficar fora e voltar. Uma pergunta por queda, só com a loja aberta. Nasce desligado.',
        palavras: 'energia luz distribuidora queimou',
        tipo: 'chave',
        ...(d.temServidor || d.ajustes.perguntaQueda ? {} : { travado: 'Esta loja não tem o servidor do Regem, e é por ele que se vê a queda. O caso se abre pela ficha do aparelho.' }),
      },
      {
        id: 'foraMinutos',
        rotulo: 'A partir de quanto tempo fora',
        ajuda: 'Queda de internet também derruba o servidor da vista. Por isso é pergunta, e não aviso.',
        palavras: 'minutos internet',
        tipo: 'selecao',
        opcoes: opcoes(d.opcoes.minutos),
      },
    ],
  },
];
