'use client';

import { useId, useState } from 'react';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { handleApiError, type ApiError } from '@/lib/api';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import { NO_GOOGLE, NOME_DO_LUGAR, type AvaliacaoAberta, type MotivoDeNaoResponder } from '@/lib/avaliacoes';
import { cn } from '@/lib/utils';
import { deAgora } from './a-resposta';

// OS DIÁLOGOS DE UMA AVALIAÇÃO: publicar (com o PIN de aprovação e o texto que todos vão ler), não responder (com o motivo) e o caminho do
// pedido ao Google. O que volta do servidor é a avaliação como ela está agora: a tela nunca conclui sozinha que a resposta foi ao ar.

interface PropsDoDialogo {
  a: AvaliacaoAberta;
  voltarPara: string;
  aoFechar: () => void;
  /** Gravou, ou descobriu que outra pessoa mudou: a avaliação de agora. */
  aoGravar: (a: AvaliacaoAberta) => void;
  /** `recado`: o porquê, quando o que se via não vale mais. */
  aoMudar: (a: AvaliacaoAberta | null, recado: string) => void;
}

/** A avaliação não é mais a que a pessoa lia, ou não existe mais para ela. */
function tratarMudanca(e: ApiError, aoMudar: PropsDoDialogo['aoMudar']): boolean {
  const agora = deAgora(e);
  if (!agora && e.status !== 404) return false;
  aoMudar(agora, handleApiError(e, 'Esta avaliação mudou enquanto você lia.'));
  return true;
}

export function Publicar({ a, texto, voltarPara, aoFechar, aoGravar, aoMudar, aoRecusar }: PropsDoDialogo & { texto: string; aoRecusar: (diz: string) => void }) {
  const id = useId();
  const pin = usePin(apiAvaliacoes.pin);
  const envio = useEnvio(pin);
  const lugar = NOME_DO_LUGAR[a.lugar];
  const enviar = () => {
    if (!pin.completo) return;
    const oQue = { id: a.id, versao: a.versao, texto };
    void envio.mandar(
      oQue,
      (pedido) => apiAvaliacoes.publicar(a.id, { pedido, versao: a.versao, texto, pin: pin.pin }),
      aoGravar,
      (e) => {
        if (e.code !== 'TEXTO_RECUSADO') return tratarMudanca(e, aoMudar);
        aoRecusar(handleApiError(e, 'O texto não pode ir ao ar assim.'));
        return true;
      },
    );
  };
  return (
    <QuadroDoEnvio titulo={`Publicar no ${lugar}`} confirmar="Publicar" pronto={pin.completo} voltarPara={voltarPara} envio={envio} p={pin} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <p className="font-semibold">É isto que todos vão ler:</p>
        <blockquote className="whitespace-pre-line break-words border-l-4 border-primary pl-3" data-texto-que-vai>
          {texto}
        </blockquote>
        <p className={texto2}>{a.lugar === 'ifood' ? 'O iFood aceita uma resposta só, e ela não muda depois.' : 'O cliente recebe um aviso do Google, e pode mudar a nota depois de ler.'}</p>
      </div>
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Publicar" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

export type Opcao<K extends string> = { v: K; rotulo: string; sub?: string };
/** Uma escolha entre poucas, com a explicação embaixo de cada uma. O cursor começa na primeira. */
export function Escolhas<K extends string>({ legenda, opcoes, valor, aoMudar }: { legenda: string; opcoes: readonly Opcao<K>[]; valor: K | ''; aoMudar: (v: K) => void }) {
  const nome = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="pb-1 text-sm font-semibold">{legenda}</legend>
      {opcoes.map((o, i) => (
        <label key={o.v} className={cn('flex min-h-11 cursor-pointer items-start gap-3 rounded-md border bg-card p-3 text-sm', valor === o.v ? 'border-foreground' : 'border-input')}>
          <input
            type="radio"
            name={nome}
            value={o.v}
            checked={valor === o.v}
            onChange={() => aoMudar(o.v)}
            className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
            {...(i === 0 ? { 'data-foco-inicial': true } : {})}
          />
          <span className="min-w-0">
            <b className="block break-words">{o.rotulo}</b>
            {o.sub && <span className={`block break-words ${texto2}`}>{o.sub}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const POR_QUE_NAO: readonly Opcao<MotivoDeNaoResponder>[] = [
  { v: 'falei', rotulo: 'Já falei com a pessoa', sub: 'Fica anotado que foi resolvido fora daqui.' },
  { v: 'xingamento', rotulo: 'É só xingamento', sub: 'Responder só alimenta.' },
  { v: 'deixar', rotulo: 'Prefiro deixar', sub: 'Ela sai do que pede você.' },
];
export function NaoResponder({ a, voltarPara, aoFechar, aoGravar, aoMudar }: PropsDoDialogo) {
  const envio = useEnvio();
  const [motivo, setMotivo] = useState<MotivoDeNaoResponder | ''>('');
  const enviar = () => {
    if (!motivo) return;
    void envio.mandar(
      { id: a.id, versao: a.versao, motivo },
      () => apiAvaliacoes.naoResponder(a.id, { versao: a.versao, motivo }),
      aoGravar,
      (e) => tratarMudanca(e, aoMudar),
    );
  };
  return (
    <QuadroDoEnvio titulo="Não responder?" confirmar="Guardar" pronto={!!motivo} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Escolhas legenda="Por quê" opcoes={POR_QUE_NAO} valor={motivo} aoMudar={setMotivo} />
      <p className={`break-words ${texto2}`}>
        A nota continua na lista e na média.
        {a.lugar === 'ifood' ? ' O caso dela em Atendimento se fecha junto.' : ''} Não dá para voltar atrás por aqui.
      </p>
    </QuadroDoEnvio>
  );
}

type DoPedido = 'propaganda' | 'ofensa' | 'nunca_veio' | 'discordo';
const O_QUE_ELA_TEM: readonly Opcao<DoPedido>[] = [
  { v: 'propaganda', rotulo: 'Não fala da loja, ou é propaganda' },
  { v: 'ofensa', rotulo: 'Tem ofensa ou ameaça' },
  { v: 'nunca_veio', rotulo: 'É de quem nunca veio, como um concorrente', sub: 'Precisa de algum sinal disso.' },
  { v: 'discordo', rotulo: 'Nada disso. Só discordo', sub: 'Então o melhor é responder.' },
];
/** O pedido é feito no próprio Google, com a conta da loja: daqui só sai o caminho, e nada fica anotado. */
export function PedirParaTirar({ voltarPara, aoFechar }: Pick<PropsDoDialogo, 'voltarPara' | 'aoFechar'>) {
  const [tem, setTem] = useState<DoPedido | ''>('');
  const abre = !!tem && tem !== 'discordo';
  return (
    <Dialogo
      titulo="Pedir ao Google para tirar"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
            Voltar
          </Button>
          {abre && (
            <a href={NO_GOOGLE} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), BOTAO_DO_PE)} onClick={aoFechar}>
              Abrir no Google
              <span className="sr-only"> (em outra aba)</span>
            </a>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">O Google só tira o que quebra a regra dele. Nota baixa, sozinha, não quebra.</p>
        <Escolhas legenda="O que esta avaliação tem" opcoes={O_QUE_ELA_TEM} valor={tem} aoMudar={setTem} />
        {abre && <p className={`break-words ${texto2}`}>Lá, ache a avaliação e use a opção de denunciar. Quem decide é o Google.</p>}
      </div>
    </Dialogo>
  );
}
