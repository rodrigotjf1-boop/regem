'use client';

import { Selo, texto2 } from '@/components/ui/lista';
import { FONTES_NAO_LIGADAS, diaCurto, type RespostaDoBanco } from '@/lib/banco-repasses';
import { quandoFoiLido } from '@/lib/quando-foi-lido';

// A faixa das fontes: o Banco com a situação real e a data do último extrato; a 99 automática, pela Financial API (R4a, mig
// 549), com a situação da leitura. As outras dizem que ainda não estão ligadas, sem botão: enquanto não existem, não há o que tocar.
const CARTAO = 'flex min-w-0 flex-col items-start gap-1 rounded-lg border border-border bg-card px-3 py-2.5';

function CartaoDaFonte({ nome, como, children }: { nome: string; como: string; children: React.ReactNode }) {
  return (
    <div className={CARTAO}>
      <span className="font-display text-sm font-bold">{nome}</span>
      <span className={`text-xs ${texto2}`}>{como}</span>
      {children}
    </div>
  );
}

function CartaoDa99({ f }: { f: NonNullable<RespostaDoBanco['fontes']['99']> | undefined }) {
  const situacao = f?.situacao ?? 'sem_integracao';
  if (situacao === 'sem_integracao')
    return (
      <CartaoDaFonte nome="99" como="Automático">
        <Selo tom="neutro">99 não ligada</Selo>
        <span className={`text-xs ${texto2}`}>Liga em Delivery › Configurações › Integrações</span>
      </CartaoDaFonte>
    );
  return (
    <CartaoDaFonte nome="99" como="Automático">
      {situacao === 'em_dia' && <Selo tom="ok">Em dia</Selo>}
      {situacao === 'nunca' && <Selo tom="info">Lendo</Selo>}
      {situacao === 'antigo' && <Selo tom="aviso">Leitura antiga</Selo>}
      {situacao === 'erro' && <Selo tom="aviso">A 99 não respondeu</Selo>}
      <span className={`text-xs ${texto2}`}>
        {situacao === 'erro' ? `${f?.lidoEm ? `${quandoFoiLido(f.lidoEm)}. ` : ''}O Regem tenta de novo sozinho` : quandoFoiLido(f?.lidoEm ?? null)}
      </span>
    </CartaoDaFonte>
  );
}

export function FaixaDasFontes({ banco, n99 }: { banco: RespostaDoBanco['fontes']['banco']; n99?: RespostaDoBanco['fontes']['99'] }) {
  return (
    <div role="group" aria-label="Fontes dos dados" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,178px),1fr))] gap-2">
      <CartaoDaFonte nome="Banco" como="Arquivo do extrato">
        {banco.situacao === 'em_dia' && <Selo tom="ok">Em dia</Selo>}
        {banco.situacao === 'antigo' && <Selo tom="aviso">Extrato antigo</Selo>}
        {banco.situacao === 'nunca' && <Selo tom="aviso">Falta o arquivo</Selo>}
        <span className={`text-xs ${texto2}`}>{banco.lidoAte ? `Lido até ${diaCurto(banco.lidoAte)}` : 'Nunca enviado'}</span>
      </CartaoDaFonte>
      {FONTES_NAO_LIGADAS.slice(0, 2).map((f) => (
        <CartaoDaFonte key={f.id} nome={f.nome} como={f.como}>
          <Selo tom="neutro">Ainda não ligado</Selo>
          <span className={`text-xs ${texto2}`}>Entra em uma próxima etapa</span>
        </CartaoDaFonte>
      ))}
      <CartaoDa99 f={n99} />
      {FONTES_NAO_LIGADAS.slice(2).map((f) => (
        <CartaoDaFonte key={f.id} nome={f.nome} como={f.como}>
          <Selo tom="neutro">Ainda não ligado</Selo>
          <span className={`text-xs ${texto2}`}>Entra em uma próxima etapa</span>
        </CartaoDaFonte>
      ))}
    </div>
  );
}
