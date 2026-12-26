'use client';

import { useId, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import type { Acontecimento, Caminho, Contador, MensagemPronta, Passo } from '@/lib/api-governo';
import { PEDE_RELER, type DuasLinhas } from '@/lib/governo';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Historico } from '@/components/financeiro/contas/pecas';

// AS PEÇAS que as certidões, as caixas e o Diário dividem: a célula de duas linhas, os passos com o detalhe, a escolha de uma opção, a
// janela das ações e as duas janelas que se repetem — a do caminho até o site do órgão e a da mensagem pronta. O site abre no navegador
// da pessoa, nunca dentro do Regem, e a mensagem quem manda é ela.

/** A data e, embaixo, a frase dela. */
export function DoisAndares({ d }: { d: DuasLinhas }) {
  return (
    <span className="block">
      <span className="font-mono">{d.em}</span>
      {d.sub && <span className={`block text-xs ${texto2}`}>{d.sub}</span>}
    </span>
  );
}

export function Passos({ passos }: { passos: readonly Passo[] }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm">
      {passos.map((p) => (
        <li key={p.texto} className="break-words">
          {p.texto}
          {p.detalhe && <span className={`block ${texto2}`}>{p.detalhe}</span>}
        </li>
      ))}
    </ol>
  );
}

export function OQueAconteceu({ itens }: { itens: readonly Acontecimento[] }) {
  if (!itens.length) return <p className={`text-sm ${texto2}`}>Nada ainda.</p>;
  return (
    <Historico
      itens={itens.map((e) => ({
        texto: e.frase,
        quem: e.quem,
        quando: dataHoraNaLoja(e.em, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      }))}
    />
  );
}

/** Uma opção entre poucas, todas à vista. */
export function Escolhas<V extends string>({ legenda, opcoes, valor, aoMudar }: { legenda: string; opcoes: readonly { v: V; rotulo: string }[]; valor: V | ''; aoMudar: (v: V) => void }) {
  const id = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-semibold">{legenda}</legend>
      {opcoes.map((o) => (
        <label
          key={o.v}
          htmlFor={`${id}-${o.v}`}
          className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm', valor === o.v ? 'border-primary bg-primary/10' : 'border-input bg-card')}
        >
          <input
            id={`${id}-${o.v}`}
            type="radio"
            name={id}
            checked={valor === o.v}
            onChange={() => aoMudar(o.v)}
            className="h-4 w-4 flex-none accent-[hsl(var(--primary))]"
          />
          <span className="min-w-0 break-words">{o.rotulo}</span>
        </label>
      ))}
    </fieldset>
  );
}

const SEM_RESPOSTA = 'Não consegui falar com o Regem. Confira a internet e tente de novo.';

/**
 * Manda uma ação e trata a resposta. Toda porta daqui reconhece a repetição: sem resposta, a janela fica aberta, e mandar de novo não
 * grava duas vezes (V149). `aoReler`: alguém mudou o que estava na tela, e ela lê de novo.
 */
export function useEnvio(aoReler: () => void) {
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<{ msg: string; code?: string; details?: unknown } | null>(null);
  const mandar = async <T,>(chamar: () => Promise<T>, feito: (r: T) => void) => {
    if (enviando) return;
    setEnviando(true);
    setFalha(null);
    try {
      feito(await chamar());
    } catch (e) {
      const { code, details } = e instanceof ApiError ? e : { code: undefined, details: undefined };
      if (code && PEDE_RELER.has(code)) {
        toast.error(handleApiError(e, 'Mudou enquanto a janela estava aberta. Confira de novo.'), 9000);
        aoReler();
      } else setFalha({ msg: handleApiError(e, SEM_RESPOSTA), code, details });
    } finally {
      setEnviando(false);
    }
  };
  return { enviando, falha, erro: falha?.msg ?? '', mandar };
}
export type Envio = Pick<ReturnType<typeof useEnvio>, 'enviando' | 'erro'>;

export function RecadoDoErro({ erro }: { erro: string }) {
  if (!erro) return null;
  return (
    <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
      {erro}
    </p>
  );
}

/** O alto da gaveta aberta: para lá volta o foco quando o botão que abriu a janela saiu com a ação. */
export const NA_GAVETA = 'gov-gaveta';

/** A janela de uma ação: "Voltar" e o que ela faz no pé. */
export function Janela({
  titulo,
  botao,
  pronto = true,
  perigo = false,
  envio,
  voltarPara = NA_GAVETA,
  aoFechar,
  aoEnviar,
  children,
}: {
  titulo: string;
  botao: string;
  pronto?: boolean;
  perigo?: boolean;
  envio: Envio;
  voltarPara?: string;
  aoFechar: () => void;
  aoEnviar: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      alerta={perigo}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" variant={perigo ? 'destructive' : 'default'} className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={aoEnviar}>
            {envio.enviando ? 'Um instante…' : botao}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {children}
        <RecadoDoErro erro={envio.erro} />
      </div>
    </Dialogo>
  );
}

/** Um endereço de fora, em outra aba do navegador da pessoa. */
export function LinkDeFora({ endereco, children, principal = false }: { endereco: string; children: React.ReactNode; principal?: boolean }) {
  return (
    <a href={endereco} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: principal ? 'default' : 'outline' }), BOTAO_DO_PE)}>
      {children}
      <ExternalLink className="ml-1.5 h-4 w-4 flex-none" aria-hidden="true" />
    </a>
  );
}

/** O caminho até o site do órgão. `doOutro`: quem entra lá é o contador ou o advogado, e o botão do site não aparece. */
export function JanelaDoCaminho({ titulo, caminho, doOutro = false, aoFechar }: { titulo: string; caminho: Caminho; doOutro?: boolean; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {caminho.endereco && !doOutro && (
            <LinkDeFora endereco={caminho.endereco} principal>
              Abrir o site
            </LinkDeFora>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Passos passos={caminho.passos} />
        <p className={texto2}>{caminho.aviso}</p>
      </div>
    </Dialogo>
  );
}

const paraQuem = (p: MensagemPronta['para']) => [p.nome, p.quem === 'contador' ? 'a contabilidade' : 'o escritório do advogado'].filter(Boolean).join(', ');

/** Pede a mensagem no clique, nunca ao abrir uma janela: cada pedido fica anotado no que aconteceu. `mostrar`: a que outra ação já trouxe. */
export function useMensagem(aoReler: () => void) {
  const envio = useEnvio(aoReler);
  const [m, setM] = useState<MensagemPronta | null>(null);
  return { ...envio, m, pedir: (chamar: () => Promise<MensagemPronta>) => void envio.mandar(chamar, setM), mostrar: setM, fechar: () => setM(null) };
}

/** O que é só do presidente, para o gerente que chegou pelo endereço (CG-12). */
export function SoDoPresidente({ titulo, aoVoltar, children }: { titulo: string; aoVoltar: () => void; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
      <p className="font-display text-base font-bold">{titulo}</p>
      <p className={texto2}>{children}</p>
      <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoVoltar}>
        Ver os papéis da loja
      </Button>
    </Card>
  );
}

/** Ninguém cadastrou o contador: o que falta e onde. */
export function JanelaSemContador({ contador, aoFechar }: { contador: Contador; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="Falta o contato do contador"
      aoFechar={aoFechar}
      largura="sm"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <a href={contador.onde.rota} className={cn(buttonVariants(), BOTAO_DO_PE)}>
            Cadastrar o contador
          </a>
        </>
      }
    >
      <p className="text-sm">O Regem escreve a mensagem para quem está em {contador.onde.texto}. Ponha lá o nome e o WhatsApp.</p>
    </Dialogo>
  );
}

/** O advogado não está no cadastro: o contato dele mora nos ajustes daqui. */
export function JanelaSemAdvogado({ aoAjustar, aoFechar }: { aoAjustar: () => void; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="Falta o contato do advogado"
      aoFechar={aoFechar}
      largura="sm"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} onClick={aoAjustar}>
            Abrir os ajustes
          </Button>
        </>
      }
    >
      <p className="text-sm">Ponha o nome do escritório e o WhatsApp nos ajustes, em &quot;O advogado e o Banco Central&quot;. Mudar o contato pede o seu PIN.</p>
    </Dialogo>
  );
}

/** A mensagem pronta: o Regem escreve, e quem manda é a pessoa, do WhatsApp dela. */
export function JanelaDaMensagem({ titulo, m, contador, aoFechar }: { titulo: string; m: MensagemPronta; contador?: Contador | null; aoFechar: () => void }) {
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(m.mensagem);
      toast.success('Mensagem copiada.');
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie à mão.');
    }
  };
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => void copiar()}>
            Copiar a mensagem
          </Button>
          <LinkDeFora endereco={m.link} principal>
            Abrir o WhatsApp
          </LinkDeFora>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          <b>Para:</b> {paraQuem(m.para)}
        </p>
        <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-secondary p-3">{m.mensagem}</p>
        <p className={texto2}>Quem manda é você: o WhatsApp abre com o texto pronto, e nada sai antes do seu toque em enviar.</p>
        {!m.para.temWhatsapp && (
          <p className={texto2}>
            Falta o número no cadastro, então o WhatsApp pergunta para quem mandar.
            {contador && ` O contato do contador fica em ${contador.onde.texto}.`}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
