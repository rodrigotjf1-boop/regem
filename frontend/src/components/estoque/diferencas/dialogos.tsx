'use client';

import { useId, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { reaisDe } from '@/lib/compras-prontas';
import {
  ACERTO_MAXIMO, RESPOSTA_MAXIMA, contaDeInicio, corpoDaLeitura, corpoDoAbate, leituraDeInicio, nomeDaAcao, respostasPorLer,
  type CamposDaLeitura, type ContaParaAbater, type DiferencaNaGaveta, type ErrosDaLeitura, type OQueEleDisse, type RespostaPronta,
} from '@/lib/diferencas-da-entrega';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { DialogoComPin } from '@/components/compras/dialogo-com-pin';
import { Escolha, Quadro } from '@/components/cozinha/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { AREA_DE_TEXTO, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';

// OS PASSOS DE UMA DIFERENÇA QUE PEDEM MAIS DE UM TOQUE: dizer o que a resposta do fornecedor vale, contar como ela se acertou, abater o crédito
// na conta a pagar e desfazer. Só o presidente chega aqui. O que o fornecedor escreveu é lido por uma pessoa: o Regem mostra o texto, avisa o que
// olhar e não conclui nada por ele.

type Passo = {
  d: DiferencaNaGaveta;
  /** Para onde vai o foco se o botão tocado já não estiver na tela. */
  voltarPara: string;
  aoFechar: () => void;
};
/** Lança a recusa que a pessoa resolve no próprio diálogo; o resto a gaveta trata, e fecha. */
type Guardar = { aoGuardar: (corpo: RespostaPronta) => Promise<void> };

function useEnviar(aoGuardar: Guardar['aoGuardar']) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  return {
    enviando,
    erro,
    async enviar(corpo: RespostaPronta) {
      if (enviando) return;
      setEnviando(true);
      setErro('');
      try {
        await aoGuardar(corpo);
      } catch (e) {
        setErro(handleApiError(e, 'Não deu certo agora. Tente de novo.'));
      } finally {
        setEnviando(false);
      }
    },
  };
}

const Falta = ({ id, texto }: { id: string; texto?: string }) =>
  texto ? <p id={id} tabIndex={-1} role="alert" className="break-words text-sm font-semibold text-destructive outline-none">{texto}</p> : null;

const COMBINOU: readonly { id: OQueEleDisse; nome: string; texto: string }[] = [
  { id: 'desconto', nome: 'Desconto na conta a pagar', texto: 'Você abate o valor na conta dele por aqui, com o PIN.' },
  { id: 'proxima', nome: 'Acerto na próxima entrega', texto: 'Quando ele entregar de novo, a diferença volta a pedir você se o crédito não veio.' },
];
const POR_FORA = '';

/** A resposta que chegou pelo Regem se escolhe; a que veio por fora, a pessoa cola, com o dia. */
export function DialogoDaResposta({ d, aoFechar, aoGuardar }: Passo & Guardar) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const hoje = hojeNaLoja();
  const chegaram = respostasPorLer(d).filter((r) => r.texto);
  const [c, setC] = useState<CamposDaLeitura>(() => leituraDeInicio(chegaram, hoje));
  const [erros, setErros] = useState<ErrosDaLeitura>({});
  const { enviando, erro, enviar } = useEnviar(aoGuardar);
  const irPara = useLevarOFoco();
  const mudar = (novo: Partial<CamposDaLeitura>) => {
    setC((antes) => ({ ...antes, ...novo }));
    setErros((antes) => ({ ...antes, ...Object.fromEntries(Object.keys(novo).map((k) => [k, undefined])) }));
  };
  const escolhida = chegaram.find((r) => r.em === c.em);

  function guardar() {
    const r = corpoDaLeitura(c, d, hoje);
    if ('corpo' in r) return void enviar(r.corpo);
    setErros(r.erros);
    irPara(r.erros.texto ? id('texto') : r.erros.dia ? id('dia') : id('diz-erro'));
  }

  return (
    <Quadro titulo={nomeDaAcao('ler_a_resposta', d)} botao="Guardar" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      {chegaram.length > 0 && (
        <Escolha rotulo="O que ele escreveu" valor={c.em} aoMudar={(em) => mudar({ em, texto: '', dia: hoje })}
          opcoes={[...chegaram.map((r) => ({ id: r.em, nome: r.quando, texto: `"${r.texto}"` })), { id: POR_FORA, nome: 'Outra, que veio por fora do Regem' }]} />
      )}
      {escolhida && escolhida.alertas.length > 0 && (
        <Faixa tom="aviso" titulo="Antes de acreditar">
          {escolhida.alertas.map((a) => <span key={a} className="block break-words">{a}</span>)}
        </Faixa>
      )}
      {!c.em && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={id('texto')}>Cole o que ele escreveu</Label>
            <textarea id={id('texto')} rows={3} maxLength={RESPOSTA_MAXIMA} className={AREA_DE_TEXTO} data-foco-inicial value={c.texto} aria-invalid={erros.texto ? true : undefined}
              aria-describedby={erros.texto ? id('texto-erro') : undefined} onChange={(e) => mudar({ texto: e.target.value })} />
            <Falta id={id('texto-erro')} texto={erros.texto} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id('dia')}>O dia em que ele escreveu</Label>
            <Input id={id('dia')} type="date" className="max-w-52" min={d.dia} max={hoje} value={c.dia} aria-invalid={erros.dia ? true : undefined}
              aria-describedby={erros.dia ? id('dia-erro') : undefined} onChange={(e) => mudar({ dia: e.target.value })} />
            <Falta id={id('dia-erro')} texto={erros.dia} />
          </div>
        </>
      )}
      <Escolha rotulo="O que ele combinou?" valor={c.diz || null} opcoes={COMBINOU} aoMudar={(diz) => mudar({ diz })} />
      <Falta id={id('diz-erro')} texto={erros.diz} />
      {d.outrasDaResposta > 0 && (
        <Marca id={id('todas')} marcada={c.paraTodas} aoMudar={(paraTodas) => mudar({ paraTodas })}>
          {d.outrasDaResposta === 1 ? 'Vale também para a outra diferença da mesma cobrança' : `Vale também para as outras ${d.outrasDaResposta} diferenças da mesma cobrança`}
        </Marca>
      )}
      <p className={`break-words text-xs ${texto2}`}>Se ele não aceitou, volte: a diferença continua aberta. Preço, conta e chave Pix novos nunca valem por mensagem.</p>
    </Quadro>
  );
}

/** Ela se resolveu por fora: a pessoa conta como, se quiser, e nada muda na conta a pagar. */
export function DialogoDoAcerto({ d, aoFechar, aoGuardar }: Passo & Guardar) {
  const base = useId();
  const [texto, setTexto] = useState('');
  const { enviando, erro, enviar } = useEnviar(aoGuardar);
  return (
    <Quadro titulo="Já acertou com ele?" botao="Já acertei" enviando={enviando} erro={erro} aoFechar={aoFechar}
      aoEnviar={() => void enviar({ versao: d.versao, ...(texto.trim() ? { texto: texto.trim() } : {}) })}>
      <p className="break-words">A diferença sai das abertas. Nada muda na conta a pagar.</p>
      <div className="space-y-1.5">
        <Label htmlFor={`${base}-texto`}>Como ficou (opcional)</Label>
        <textarea id={`${base}-texto`} rows={3} maxLength={ACERTO_MAXIMO} className={AREA_DE_TEXTO} data-foco-inicial value={texto} onChange={(e) => setTexto(e.target.value)} />
      </div>
    </Quadro>
  );
}

const reais = (centavos: number) => <span className="whitespace-nowrap">{reaisDe(centavos)}</span>;

/** O crédito que ele confirmou por escrito sai do valor de uma conta a pagar dele. */
export function DialogoDeAbater({ d, voltarPara, aoFechar, aoGuardar }: Passo & { aoGuardar: (corpo: ReturnType<typeof corpoDoAbate>, conta: ContaParaAbater) => Promise<void> }) {
  const servem = (d.contas?.itens ?? []).filter((x) => x.porQueNao === null);
  const [qual, setQual] = useState(() => contaDeInicio(d.contas));
  const conta = servem.find((x) => x.id === qual) ?? null;
  const valor = reaisDe(d.valorCentavos ?? 0);
  return (
    <DialogoComPin titulo={servem.length > 1 ? `Abater ${valor} de qual conta?` : `Abater ${valor} desta conta?`} botao="Abater com o PIN" oQue="Abater na conta"
      pronto={!!conta} voltarPara={voltarPara} aoFechar={aoFechar} aoConfirmar={async (pin) => { if (conta) await aoGuardar(corpoDoAbate(d.versao, conta, pin), conta); }}>
      {servem.length > 1 && (
        <Escolha rotulo="A conta" valor={qual || null} aoMudar={setQual} opcoes={servem.map((x) => ({ id: x.id, nome: x.nome, texto: [x.desta ? 'Desta entrega' : '', x.vence].filter(Boolean).join('. ') || undefined }))} />
      )}
      {conta && (
        <Pares>
          {servem.length === 1 && <Par rotulo="Conta">{conta.nome}{conta.vence && <span className={`block text-xs ${texto2}`}>{conta.vence}</span>}</Par>}
          <Par rotulo="Hoje">{reais(conta.hojeCentavos)}</Par>
          <Par rotulo="Com o crédito"><b>{reais(conta.ficaCentavos)}</b></Par>
          {d.escreveu && <Par rotulo="Ele escreveu">{`"${d.escreveu.texto}"`}<span className={`block text-xs ${texto2}`}>{d.escreveu.quando}</span></Par>}
        </Pares>
      )}
      <p className={`break-words ${texto2}`}>Muda só o valor a pagar aqui. O boleto novo, ou o desconto no pagamento, quem manda é o fornecedor.</p>
    </DialogoComPin>
  );
}

/** O desconto sai da conta, e a diferença volta a esperar o abatimento. */
export function DialogoDeDesfazer({ d, voltarPara, aoFechar, aoGuardar }: Passo & { aoGuardar: (pin: string) => Promise<void> }) {
  return (
    <DialogoComPin titulo="Desfazer o desconto na conta?" botao="Desfazer com o PIN" oQue="Desfazer o desconto" voltarPara={voltarPara} aoFechar={aoFechar} aoConfirmar={aoGuardar}>
      <p className="break-words">
        A conta volta ao valor de antes{d.valorCentavos ? <>, com mais {reais(d.valorCentavos)}</> : ''}, e a diferença fica aberta de novo, esperando o abatimento.
      </p>
    </DialogoComPin>
  );
}
