'use client';

import { useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import type { ModeloNaTela, QualModelo, SituacaoDoModelo } from '@/lib/envio-ao-fornecedor';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { useLeitura } from '@/components/relatorios/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';

// O MODELO DO WHATSAPP, em Configurações › Compras: com o WhatsApp oficial, a Meta só entrega a quem não escreveu à loja nas últimas 24
// horas a mensagem que ela aprovou antes. São dois: o do pedido, que vale também para a cotação e os recados, e o da cobrança, que tem o texto
// próprio e a foto da conferência. O presidente manda cada um para a análise uma vez; isto não escreve a fornecedor nenhum.

const NOME = { pedido: { um: 'o pedido', varios: 'os pedidos' }, cobranca: { um: 'a cobrança', varios: 'as cobranças' } } as const;
const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const DIZ: Readonly<Record<SituacaoDoModelo, (n: (typeof NOME)[QualModelo]) => { titulo: string; texto: string }>> = {
  sem_whatsapp: (n) => ({ titulo: 'A loja não tem um WhatsApp ligado ao Regem', texto: `Até lá, ${n.varios} vão por e-mail.` }),
  dispensa: () => ({ titulo: 'Não precisa', texto: 'O WhatsApp ligado pelo QR Code manda sem modelo.' }),
  falta: (n) => ({ titulo: 'Falta mandar para a Meta aprovar', texto: `Sem isso, ${n.um} só sai pelo WhatsApp para quem escreveu à loja nas últimas 24 horas.` }),
  em_analise: () => ({ titulo: 'A Meta está analisando', texto: 'A resposta dela aparece aqui.' }),
  aprovado: (n) => ({ titulo: 'Aprovado pela Meta', texto: `${maiuscula(n.um)} sai pelo WhatsApp a qualquer hora.` }),
  recusado: (n) => ({ titulo: 'A Meta não aprovou', texto: `Fale com o suporte da DMS. Até lá, ${n.varios} vão por e-mail.` }),
};

export function ModeloDaMeta({ qual }: { qual: QualModelo }) {
  const { dados, erro, carregando, recarregar } = useLeitura(() => apiCompras.modelo(qual), qual);
  const [depois, setDepois] = useState<ModeloNaTela | null>(null);
  const [mandando, setMandando] = useState(false);
  const [falhou, setFalhou] = useState('');
  const m = depois ?? dados;

  async function mandar() {
    if (mandando) return;
    setMandando(true);
    setFalhou('');
    try {
      const agora = await apiCompras.mandarOModelo(qual);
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
  const diz = DIZ[m.situacao](NOME[qual]);
  return (
    <div className="space-y-2 text-sm" data-modelo={m.situacao} data-qual={qual}>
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
