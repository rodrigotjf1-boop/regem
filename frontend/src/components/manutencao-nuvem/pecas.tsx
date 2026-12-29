'use client';

import { useId, useRef, useState } from 'react';
import { useEnvio as useEnvioComum } from '@/components/cozinha/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Carregando, useTela } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { NA_LOJA } from '@/lib/api-manutencao-nuvem';
import type { OQueAbre } from '@/components/manutencao/agenda';

// AS PEÇAS DO QUE É SÓ DA NUVEM em Tarefas › Manutenção (protótipo `mockups/regem-manutencao-preventiva.html`, fases M2 e M3): os consertos e a
// conta, os orçamentos e "Queimou com a luz". A agenda e os aparelhos continuam em `components/manutencao/`, e valem também no servidor da loja.

/** Quem sabe abrir outra gaveta: a da ficha leva ao caso da luz e aos orçamentos, e de volta. */
export type AoAbrir = (o: OQueAbre) => void;

/** O que mudou enquanto a pessoa olhava: o quadro fecha, a tela relê e o aviso diz o que aconteceu. */
const PEDE_RELER: ReadonlySet<string> = new Set([
  'HISTORIA_MUDOU',
  'CONTA_MUDOU',
  'JA_DESFEITA',
  'ANOTACAO_NAO_ENCONTRADA',
  'ANOTACAO_JA_GRAVADA',
  'PEDIDO_JA_ANOTADO',
  'PEDIDO_DE_OUTRO',
  'FORA_DE_USO',
  'ORCAMENTO_MUDOU',
  'ORCAMENTO_ENCERRADO',
  'ORCAMENTO_JA_GRAVADO',
  'EMPRESA_NAO_ENCONTRADA',
  'EMPRESA_ESCOLHIDA',
  'EMPRESA_JA_ESTA',
  'SEM_PRECO',
  'ENVIO_RESOLVIDO',
  'QUEDA_RESPONDIDA',
  'QUEDA_MUDOU',
  'QUEDA_NAO_ENCONTRADA',
  'CASO_MUDOU',
  'CASO_ABERTO',
  'CASO_ENCERRADO',
  'CASO_JA_GRAVADO',
  'CASO_NAO_ENCONTRADO',
  'PASSO_JA_GRAVADO',
  'PASSO_NAO_ENCONTRADO',
  'PASSO_ANTES_DA_QUEDA',
  'JA_ANOTADO',
  'JA_PODE_CONSERTAR',
  'FALTA_O_PEDIDO',
  'NADA_A_ENTREGAR',
  'JA_DESFEITO',
  'NAO_E_O_ULTIMO',
]);
const pedeQueReleia = (e: unknown): boolean => e instanceof ApiError && !!e.code && PEDE_RELER.has(e.code);
/** O envio de todo quadro daqui: o `id` nasce com ele, e repetir não grava duas vezes. */
export const useEnvio = (p: { aoMudar: () => void; aoFechar: () => void }) => useEnvioComum({ ...p, pedeQueReleia });

/** Nada é pedido, e nada chega: a parte da nuvem não aparece. */
export const SEM_NUVEM = () => new Promise<never>(() => undefined);
/** Lê o que é só da nuvem. No servidor da loja estas rotas não existem, e nada é pedido: a tela fica com a parte da agenda. */
export const useDaNuvem = <T,>(buscar: () => Promise<T>, vez: number, falha: string, aCada = 0) => useTela<T>(NA_LOJA ? SEM_NUVEM : buscar, vez, falha, NA_LOJA ? 0 : aCada);

/** Antes do quadro: o que ele oferece ainda está chegando, ou não veio. Quando chega, o quadro entra no lugar, com o foco no primeiro campo. */
export function QuadroLendo({ titulo, texto, erro, tentar, aoFechar }: { titulo: string; texto: string; erro?: string; tentar: () => void; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      {erro ? <Falhou msg={erro} tentar={tentar} /> : <Carregando texto={texto} linhas={3} />}
    </Dialogo>
  );
}

/** Um texto pronto: quem manda é a pessoa, pelo caminho dela. */
export function ParaCopiar({ rotulo, texto, dica, linhas = 8 }: { rotulo: string; texto: string; dica?: string | null; linhas?: number }) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [dito, setDito] = useState('');
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setDito('Texto copiado.');
    } catch {
      area.current?.focus();
      area.current?.select();
      setDito('Não consegui copiar sozinho. O texto está marcado: copie pelo menu do aparelho.');
    }
  };
  return (
    <div className="space-y-1.5 text-sm">
      <Label htmlFor={id}>{rotulo}</Label>
      <textarea ref={area} id={id} rows={linhas} readOnly className={AREA_DE_TEXTO} value={texto} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => void copiar()}>
          Copiar
        </Button>
        <span role="status" className="min-w-0 break-words font-semibold">
          {dito}
        </span>
      </div>
      {dica && <p className={`break-words ${texto2}`}>{dica}</p>}
    </div>
  );
}

/** Um campo com o rótulo dele e, embaixo, o que ajuda a preencher. */
export function Campo({ id, rotulo, dica, children }: { id: string; rotulo: string; dica?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {dica && <p className={`break-words ${texto2}`}>{dica}</p>}
    </div>
  );
}
