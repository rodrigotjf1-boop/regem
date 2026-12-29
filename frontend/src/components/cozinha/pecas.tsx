'use client';

import { useId, useRef, useState } from 'react';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import type { Ajuste } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { getCategoria, handleApiError, podePerm } from '@/lib/api';
import { TOM_DA_FAIXA, type FaixaDaTela, type LojaNaTela, type Quem, type TextoComFonte } from '@/lib/cozinha';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { pedeReler, useAberto } from './ganchos';

// AS PEÇAS DAS MEDIDAS DA COZINHA (protótipo `mockups/regem-seguranca-dos-alimentos.html`): a faixa com a lista de nomes, a regra com a
// norma de onde ela saiu, e o quadro dos diálogos, com o envio que trata cada resposta do servidor. O resto vem das peças comuns.

/** Onde se mede e quem está na tela: vai com a medida que precisar esperar a rede. */
export interface OndeSeMede {
  loja: LojaNaTela;
  eu: Quem;
  deNovoMinutos: number;
}

/** O presidente tem todas as permissões. Aqui só se esconde o que a pessoa não pode: quem confere é o servidor. */
export const temPermissao = (chave: string): boolean => getCategoria() === 'presidente' || podePerm(chave);

/** O ajuste que a tela só mostra: a frase no lugar do controle. */
export const soParaLer = (id: string, rotulo: string, texto: string, ajuda?: string): Ajuste => ({
  id,
  rotulo,
  ajuda,
  tipo: 'livre',
  desenhar: () => <span className="block text-sm font-semibold">{texto}</span>,
});

export function FaixaDaCozinha({ faixa }: { faixa: FaixaDaTela }) {
  return (
    <Faixa tom={TOM_DA_FAIXA[faixa.tom]} titulo={faixa.titulo}>
      {faixa.texto && <span className="block">{faixa.texto}</span>}
      {faixa.linhas.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {faixa.linhas.map((l, i) => (
            <li key={`${l.nome}-${i}`} className="break-words">
              <b>{l.nome}</b>: {l.texto}
            </li>
          ))}
        </ul>
      )}
    </Faixa>
  );
}

/** O que a regra diz e a norma, com o item e a página em que está escrito. */
export function RegraComFonte({ regra }: { regra: TextoComFonte }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="break-words">{regra.texto}</p>
      {regra.fontes.map((f) => (
        <p key={f} className={`break-words text-xs ${texto2}`}>
          {f}
        </p>
      ))}
    </div>
  );
}

/**
 * O envio de uma anotação que só entra com o servidor no ar (o óleo, as amostras, a comida que saiu do fogo, a correção). O `id` nasce com o
 * diálogo: sem resposta, tentar de novo manda o mesmo, e nada entra duas vezes. `perguntou`: a recusa que vira pergunta no próprio quadro.
 * `pedeQueReleia`: a recusa de quem chegou depois; o quadro fecha e a tela relê. `aoDarCerto` devolve "fica" quando ainda há o que fazer nele.
 */
export function useEnvio({
  aoMudar,
  aoFechar,
  perguntou,
  pedeQueReleia = pedeReler,
}: {
  aoMudar: () => void;
  aoFechar: () => void;
  perguntou?: (e: unknown) => boolean;
  pedeQueReleia?: (e: unknown) => boolean;
}) {
  const id = useRef('');
  id.current ||= uuid();
  const aberto = useAberto();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async <T extends { texto?: string }>(chamar: (id: string) => Promise<T>, aoDarCerto?: (r: T) => 'fica' | void): Promise<void> => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      const r = await chamar(id.current);
      const fica = aoDarCerto?.(r) === 'fica';
      if (!aoDarCerto) toast.success(r.texto || 'Anotado.');
      aoMudar();
      if (aberto.current && !fica) aoFechar();
    } catch (e) {
      if (perguntou?.(e)) return;
      const motivo = handleApiError(e, 'Não consegui anotar agora. Tente de novo.');
      const releia = pedeQueReleia(e);
      if (releia) aoMudar();
      if (aberto.current && !releia) return setErro(motivo);
      toast.error(motivo, 9000);
      if (aberto.current) aoFechar();
    } finally {
      setEnviando(false);
    }
  };
  return { enviando, erro, setErro, mandar };
}

/** O quadro de todo diálogo daqui: "Voltar" e a ação no pé. O Enter do teclado envia, como o botão. */
export function Quadro({
  titulo,
  botao,
  pronto = true,
  enviando,
  erro,
  aoFechar,
  aoEnviar,
  children,
}: {
  titulo: string;
  botao: string;
  pronto?: boolean;
  enviando: boolean;
  erro: string;
  aoFechar: () => void;
  aoEnviar: () => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={id} className={BOTAO_DO_PE} disabled={!pronto || enviando}>
            {enviando ? 'Um instante…' : botao}
          </Button>
        </>
      }
    >
      <form
        id={id}
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (pronto && !enviando) aoEnviar();
        }}
      >
        {children}
        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
      </form>
    </Dialogo>
  );
}

/** Uma escolha entre poucas, com o que muda em cada uma escrito embaixo. */
export function Escolha<T extends string>({
  rotulo,
  opcoes,
  valor,
  aoMudar,
}: {
  rotulo: string;
  opcoes: readonly { id: T; nome: string; texto?: string }[];
  valor: T | null;
  aoMudar: (v: T) => void;
}) {
  const grupo = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">{rotulo}</legend>
      {opcoes.map((o) => (
        <label key={o.id} htmlFor={`${grupo}-${o.id}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
          <input
            id={`${grupo}-${o.id}`}
            type="radio"
            name={grupo}
            checked={valor === o.id}
            onChange={() => aoMudar(o.id)}
            className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
          />
          <span className="min-w-0 break-words">
            <span className="block font-semibold">{o.nome}</span>
            {o.texto && <span className={`block ${texto2}`}>{o.texto}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
