'use client';

import { useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import type { ModeloNaTela, SituacaoDoModelo } from '@/lib/envio-ao-fornecedor';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { useLeitura } from '@/components/relatorios/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';

// O MODELO DO WHATSAPP, em Configurações › Compras: com o WhatsApp oficial, a Meta só entrega a quem não escreveu à loja nas últimas 24
// horas a mensagem que ela aprovou antes. O presidente manda o texto para a análise uma vez; isto não escreve a fornecedor nenhum.

const DIZ: Readonly<Record<SituacaoDoModelo, { titulo: string; texto: string }>> = {
  sem_whatsapp: { titulo: 'A loja não tem um WhatsApp ligado ao Regem', texto: 'Até lá, os pedidos vão por e-mail.' },
  dispensa: { titulo: 'Não precisa', texto: 'O WhatsApp ligado pelo QR Code manda sem modelo.' },
  falta: { titulo: 'Falta mandar para a Meta aprovar', texto: 'Sem isso, o pedido só sai pelo WhatsApp para quem escreveu à loja nas últimas 24 horas.' },
  em_analise: { titulo: 'A Meta está analisando', texto: 'A resposta dela aparece aqui.' },
  aprovado: { titulo: 'Aprovado pela Meta', texto: 'O pedido sai pelo WhatsApp a qualquer hora.' },
  recusado: { titulo: 'A Meta não aprovou', texto: 'Fale com o suporte da DMS. Até lá, os pedidos vão por e-mail.' },
};

export function ModeloDaMeta() {
  const { dados, erro, carregando, recarregar } = useLeitura(apiCompras.modelo, 'modelo');
  const [depois, setDepois] = useState<ModeloNaTela | null>(null);
  const [mandando, setMandando] = useState(false);
  const [falhou, setFalhou] = useState('');
  const m = depois ?? dados;

  async function mandar() {
    if (mandando) return;
    setMandando(true);
    setFalhou('');
    try {
      const agora = await apiCompras.mandarOModelo();
      setDepois(agora);
      if (agora.situacao === 'em_analise' || agora.situacao === 'aprovado') toast.success('Modelo mandado para a Meta.');
    } catch (e) {
      setFalhou(handleApiError(e, 'Não consegui mandar o modelo agora. Tente de novo daqui a pouco.'));
    } finally {
      setMandando(false);
    }
  }

  if (!m)
    return erro ? (
      <span role="alert" className="block text-sm">
        <span className="block break-words">Não consegui ver o modelo agora. {erro}</span>
        <Button type="button" variant="outline" size="sm" className="mt-2" disabled={carregando} onClick={recarregar}>Tentar de novo</Button>
      </span>
    ) : (
      <span role="status" className={`block text-sm ${texto2}`}>Vendo com a Meta…</span>
    );
  const diz = DIZ[m.situacao];
  return (
    <div className="space-y-2 text-sm" data-modelo={m.situacao}>
      <p role="status" className="break-words"><b className="block">{diz.titulo}</b>{diz.texto}</p>
      {m.motivo && <p className={`break-words text-xs ${texto2}`}>O que a Meta respondeu: {m.motivo}</p>}
      {m.situacao !== 'sem_whatsapp' && m.situacao !== 'dispensa' && <p className={`break-words border-l-2 border-border pl-2 text-xs ${texto2}`}>{m.texto}</p>}
      {falhou && <p role="alert" className="break-words font-semibold text-destructive">{falhou}</p>}
      {m.podeMandar && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={mandando} onClick={() => void mandar()}>{mandando ? 'Mandando…' : 'Mandar para a Meta aprovar'}</Button>
      )}
    </div>
  );
}
