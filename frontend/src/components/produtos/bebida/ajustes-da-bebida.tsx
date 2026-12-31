'use client';

import { useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { handleApiError } from '@/lib/api';
import { apiBebida } from '@/lib/api-bebida';
import type { QuadroDaBebida } from '@/lib/bebida-pela-internet';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';

// OS AJUSTES DA BEBIDA (protótipo `mockups/regem-lojas-nos-aplicativos.html`, "Ajustes"), só do presidente. Moram na própria aba, e não em Mister ›
// Avisos e relatórios: a regra da bebida vale com a frente dos aplicativos desligada, e lá nada aparece.

const ID = 'bebida-ajustes';
const cadeado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;
const naTela = (q: QuadroDaBebida): Valores => ({ pedeDocumento: q.via.pedeDocumento });

const grupos = (q: QuadroDaBebida): GrupoDeAjustes[] => [
  {
    titulo: 'Bebida alcoólica',
    itens: [
      { id: 'pedeDocumento', rotulo: 'Escrever "pedir documento" na via do entregador', ajuda: `Só quando o pedido tem bebida com álcool. Sai: "${q.via.texto}"`, tipo: 'chave', palavras: 'impressão idade menor' },
      { id: 'whatsapp', rotulo: 'Bebida pelo WhatsApp', ajuda: 'O atendente segue a escolha do cardápio digital.', tipo: 'livre', palavras: 'robô atendente', desenhar: cadeado('Igual ao cardápio digital') },
      { id: 'menor', rotulo: 'Cliente que diz ser menor', ajuda: 'A conversa passa para uma pessoa da equipe.', tipo: 'livre', palavras: 'idade 18 anos', desenhar: cadeado('Nunca vende') },
    ],
  },
];

export function AjustesDaBebida({ q, aoFeito }: { q: QuadroDaBebida; aoFeito: (q: QuadroDaBebida) => void }) {
  const salvos = naTela(q);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  // A barra sai com o botão tocado, e o foco vai ao título; quem já está em outro ajuste continua nele.
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);
  const GRUPOS = grupos(q);

  const salvar = async () => {
    if (salvando || !alterados(GRUPOS, valores, salvos).length) return;
    setErro('');
    setSalvando(true);
    try {
      const enviados = valores;
      const novo = await apiBebida.via(valores.pedeDocumento === true);
      aoFeito(novo);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, naTela(novo)));
      toast.success('Ajuste salvo.');
      irParaOTitulo();
    } catch (e) {
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Ajustes
      id={ID}
      titulo="Ajustes"
      grupos={GRUPOS}
      valores={valores}
      salvos={salvos}
      aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
      aoSalvar={() => void salvar()}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
        irParaOTitulo();
      }}
      salvando={salvando}
      erro={erro}
    />
  );
}
