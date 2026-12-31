'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Escolhas, type Opcao } from '@/components/delivery/avaliacoes/dialogos-da-resposta';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { handleApiError, type ApiError } from '@/lib/api';
import { apiProblemas } from '@/lib/api-problemas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { brindeEscrito, precoDaMensagem, type Brinde, type PorQueNaoMandar, type ProblemaAberto, type RespostaDaCozinha, type Trocas } from '@/lib/problemas';

// OS DIÁLOGOS DE QUEM TEVE PROBLEMA: mandar com o brinde (com o PIN), trocar o brinde, a mensagem paga (com o preço antes), o que a cozinha disse
// e não mandar. O que volta do servidor é a pessoa como ela está agora: a tela nunca conclui sozinha que a desculpa saiu.

export interface PropsDoDialogo {
  p: ProblemaAberto;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (p: ProblemaAberto) => void;
  /** O que se via não vale mais. Nulo: a tela lê de novo. */
  aoMudar: (p: ProblemaAberto | null, recado: string) => void;
}

const RELEIA: ReadonlySet<string> = new Set(['NAO_CABE', 'BRINDE_MUDOU', 'PROBLEMA_NAO_ENCONTRADO', 'SO_PRESIDENTE', 'SEM_MODELO', 'JA_MANDADA']);
/** A recusa que traz a pessoa como ela está agora, ou que pede outra leitura. `true`: tratada, e o diálogo se fecha. */
export function tratarMudanca(e: ApiError, aoMudar: PropsDoDialogo['aoMudar']): boolean {
  const agora = (e.details as { problema?: ProblemaAberto } | undefined)?.problema;
  if (!agora?.id && !RELEIA.has(e.code ?? '')) return false;
  aoMudar(agora?.id ? agora : null, handleApiError(e, 'Isto mudou enquanto você lia.'));
  return true;
}

/** Com um brinde, a pessoa lê a mensagem, vê o que vai junto e digita o PIN. */
export function MandarComBrinde({ p, texto, brinde, voltarPara, aoFechar, aoGravar, aoMudar, aoRecusar }: PropsDoDialogo & { texto: string; brinde: Brinde; aoRecusar: (diz: string) => void }) {
  const id = useId();
  const pin = usePin(apiProblemas.pin);
  const envio = useEnvio(pin);
  const enviar = () => {
    if (!pin.completo) return;
    const corpo = { versao: p.versao, texto, brinde: brinde.chave, marca: brinde.marca, paga: false };
    void envio.mandar(
      { id: p.id, ...corpo },
      (pedido) => apiProblemas.mandar(p.id, { pedido, ...corpo, pin: pin.pin }),
      aoGravar,
      (e) => {
        if (e.code !== 'TEXTO_RECUSADO') return tratarMudanca(e, aoMudar);
        aoRecusar(handleApiError(e, 'O texto não pode ir assim.'));
        return true;
      },
    );
  };
  return (
    <QuadroDoEnvio titulo={`Mandar a desculpa para ${p.nome}`} confirmar="Mandar" pronto={pin.completo} voltarPara={voltarPara} envio={envio} p={pin} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <blockquote className="whitespace-pre-line break-words border-l-4 border-primary pl-3" data-texto-que-vai>
          {texto}
        </blockquote>
        <p className="break-words">
          Vai junto: <b>{brindeEscrito(brinde)}</b>, por {brinde.valeDias} dias.
        </p>
        <p className={`break-words ${texto2}`}>O Regem escreve o brinde, o código e a validade embaixo do seu texto. O valor sai do limite da loja, e só conta se a mensagem sair.</p>
      </div>
      <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Dar um brinde" aoConfirmar={enviar} />
    </QuadroDoEnvio>
  );
}

/** A conversa fechou: só o texto que a Meta liberou, com o preço à vista antes do toque. */
export function MandarPaga({ p, voltarPara, aoFechar, aoGravar, aoMudar }: PropsDoDialogo) {
  const envio = useEnvio();
  const preco = precoDaMensagem(p.paga?.preco ?? null);
  const enviar = () => {
    const corpo = { versao: p.versao, texto: '', brinde: '', marca: '', paga: true };
    void envio.mandar(
      { id: p.id, ...corpo },
      (pedido) => apiProblemas.mandar(p.id, { pedido, ...corpo }),
      aoGravar,
      (e) => tratarMudanca(e, aoMudar),
    );
  };
  return (
    <QuadroDoEnvio titulo={`Mandar a desculpa para ${p.nome}`} confirmar={preco ? `Mandar por ${preco}` : 'Mandar a mensagem paga'} pronto voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <p>A mensagem sai com o texto que a Meta liberou: o nome da pessoa, o número do pedido, a frase abaixo e o pedido de desculpa.</p>
        <blockquote className="break-words border-l-4 border-primary pl-3" data-texto-que-vai>
          {p.paga?.frase}
        </blockquote>
        <p className={`break-words ${texto2}`}>Vai só a desculpa, sem brinde. Se a pessoa responder, a conversa abre de novo, e aí é de graça.</p>
      </div>
    </QuadroDoEnvio>
  );
}

const DA_COZINHA: readonly Opcao<RespostaDaCozinha>[] = [
  { v: 'saiu_sem', rotulo: 'O erro foi nosso', sub: 'Escrevo a desculpa, com o brinde se couber.' },
  { v: 'saiu_certo', rotulo: 'O pedido saiu certo', sub: 'Escrevo uma resposta educada, sem brinde.' },
  { v: 'ninguem_lembra', rotulo: 'Ninguém lembra', sub: 'Na dúvida, fico com o cliente.' },
];
export function OQueACozinhaDisse(props: PropsDoDialogo) {
  return (
    <Decidir
      {...props}
      titulo="O que a cozinha disse?"
      confirmar="Continuar"
      legenda={`O pedido de ${props.p.nome}`}
      opcoes={DA_COZINHA}
      gravar={(resposta) => apiProblemas.conferir(props.p.id, { versao: props.p.versao, resposta })}
    />
  );
}

const POR_QUE_NAO: readonly Opcao<PorQueNaoMandar>[] = [
  { v: 'falei', rotulo: 'Já falei com a pessoa', sub: 'Fica anotado que foi resolvido fora daqui.' },
  { v: 'nao_foi_erro', rotulo: 'Não foi erro da loja', sub: 'Ela sai da conta de quem voltou a pedir.' },
  { v: 'outro', rotulo: 'Outro motivo' },
];
export function NaoMandar(props: PropsDoDialogo) {
  return (
    <Decidir {...props} titulo="Não mandar a desculpa?" confirmar="Guardar" legenda="Por quê" opcoes={POR_QUE_NAO} gravar={(motivo) => apiProblemas.naoMandar(props.p.id, { versao: props.p.versao, motivo })}>
      <p className={`break-words ${texto2}`}>Dá para voltar atrás enquanto a resposta estiver no prazo.</p>
    </Decidir>
  );
}

function Decidir<K extends string>({
  titulo,
  confirmar,
  legenda,
  opcoes,
  gravar,
  voltarPara,
  aoFechar,
  aoGravar,
  aoMudar,
  children,
}: PropsDoDialogo & { titulo: string; confirmar: string; legenda: string; opcoes: readonly Opcao<K>[]; gravar: (v: K) => Promise<ProblemaAberto>; children?: React.ReactNode }) {
  const envio = useEnvio();
  const [v, setV] = useState<K | ''>('');
  const enviar = () => {
    if (v) void envio.mandar(v, () => gravar(v), aoGravar, (e) => tratarMudanca(e, aoMudar));
  };
  return (
    <QuadroDoEnvio titulo={titulo} confirmar={confirmar} pronto={!!v} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Escolhas legenda={legenda} opcoes={opcoes} valor={v} aoMudar={setV} />
      {children}
    </QuadroDoEnvio>
  );
}

const SEM_BRINDE = 'nada';
/** O que cabe hoje no limite, para esta pessoa. Trocar aqui não grava nada: o brinde vai com a mensagem. */
export function TrocarOBrinde({ p, escolhido, voltarPara, aoFechar, aoTrocar }: Pick<PropsDoDialogo, 'p' | 'voltarPara' | 'aoFechar'> & { escolhido: Brinde | null; aoTrocar: (b: Brinde | null) => void }) {
  const [t, setT] = useState<Trocas | null>(null);
  const [erro, setErro] = useState('');
  const [v, setV] = useState(escolhido?.chave ?? SEM_BRINDE);
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(() => {
    setErro('');
    void ler(
      () => apiProblemas.brindes(p.id),
      setT,
      (e) => setErro(handleApiError(e, 'Não consegui ler os brindes agora.')),
    );
  }, [ler, p.id]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const opcoes: Opcao<string>[] = [...(t?.itens ?? []).map((b) => ({ v: b.chave, rotulo: brindeEscrito(b), sub: `Vale por ${b.valeDias} dias.` })), { v: SEM_BRINDE, rotulo: 'Nada, só a desculpa' }];
  // O escolhido pode não caber mais: aí nada fica marcado, e a pessoa escolhe de novo.
  const marcada = opcoes.some((o) => o.v === v) ? v : '';
  return (
    <Dialogo
      titulo="Trocar o brinde"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!t || !marcada} onClick={() => aoTrocar(t?.itens.find((b) => b.chave === marcada) ?? null)}>
            Trocar
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {erro ? (
          <Falhou msg={erro} tentar={carregar} />
        ) : !t ? (
          <SkeletonList rows={3} />
        ) : (
          <>
            {t.porQue && <p className="break-words font-semibold">{t.porQue}</p>}
            <Escolhas legenda="No próximo pedido" opcoes={opcoes} valor={marcada} aoMudar={setV} />
            {t.passa && <p className={`break-words ${texto2}`}>{t.passa} passa do limite por problema.</p>}
          </>
        )}
      </div>
    </Dialogo>
  );
}
