'use client';

import { useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiAlimentos } from '@/lib/api-alimentos';
import { situacaoDoAviso } from '@/lib/avisos-ao-cliente';
import { GavetaDoPrato } from './gaveta-do-prato';
import { MarcasDoPrato } from './pecas-dos-avisos';

// O cartão "Avisos ao cliente" no editor do produto: a situação, o texto que o cliente lê e a mesma gaveta de Cadastros › Cardápio › Avisos
// ao cliente. Usar com `key` do produto: a leitura é de um só.
export function AvisosDoProdutoCard({ produtoId }: { produtoId: string }) {
  const { l, carregar } = useLeitura(() => apiAlimentos.avisosDoPrato(produtoId), 0, 'Não consegui ler os avisos deste produto agora.');
  const [aberta, setAberta] = useState(false);
  const p = l.tipo === 'ok' ? (l.v.produtos[0] ?? null) : null;
  const situacao = p && situacaoDoAviso(p.aviso);
  return (
    <Card className="mt-4 space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-sm font-bold">Avisos ao cliente</h3>
          {situacao && <Selo tom={situacao.tom}>{situacao.chip}</Selo>}
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setAberta(true)} disabled={!p}>
          Abrir os avisos
        </Button>
      </div>
      {l.tipo === 'lendo' && (
        <p className={texto2} role="status">
          Carregando…
        </p>
      )}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} Mostrando a última leitura.`} tentar={carregar} />}
      {l.tipo === 'ok' && !p && <p className={texto2}>Este produto não está no cardápio.</p>}
      {p && (
        <>
          <p className="break-words">{p.texto}</p>
          <MarcasDoPrato p={p} />
          {p.falta && <p className={`break-words ${texto2}`}>{p.falta}</p>}
        </>
      )}
      {aberta && p && l.tipo === 'ok' && <GavetaDoPrato p={p} d={l.v} aoMudar={carregar} aoFechar={() => setAberta(false)} />}
    </Card>
  );
}
