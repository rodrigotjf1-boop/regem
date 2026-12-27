'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { confirmouEscrevendo } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { PedidoMandado, PedidoNaTela } from '@/lib/saude-trabalho';
import { cn } from '@/lib/utils';
import { EscrevaParaConfirmar } from '@/components/dados-da-loja/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Faixa, LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button, buttonVariants } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Dica } from './pecas';

// MARCAR O EXAME (SST-6): a mensagem à clínica da loja vem pronta do servidor, com o nome e a função de cada pessoa e o dia mais calmo. Quem
// pede pode trocar o dia; a mensagem e a dica mudam com ele, e só vale a resposta da última troca (V64). Escreve "enviar" e o número, e a
// conversa abre no WhatsApp ou no e-mail dela: quem manda é a pessoa. O CPF não vai.

/** Trocar o dia pela seta do teclado muda várias vezes por segundo: a leitura espera a mão parar. */
const ESPERA = 250;
/** O endereço vem do servidor, e a tela só abre o que é uma conversa ou um e-mail. */
const EH_CONVERSA = /^(https:\/\/wa\.me\/|mailto:)/;

/** Depois do sim. Fechar sem abrir a conversa é fácil de errar: o pedido está anotado, e a clínica não recebeu nada. */
function MensagemPronta({ m, porOnde, aoFechar }: { m: PedidoMandado; porOnde: 'whatsapp' | 'email'; aoFechar: () => void }) {
  const [abriu, setAbriu] = useState(false);
  const [avisado, setAvisado] = useState(false);
  const pelo = porOnde === 'whatsapp' ? 'WhatsApp' : 'e-mail';
  const fechar = () => (abriu || avisado ? aoFechar() : setAvisado(true));
  return (
    <Dialogo
      titulo="Falta apertar enviar"
      aoFechar={fechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={fechar}>
            {avisado && !abriu ? 'Fechar assim mesmo' : 'Fechar'}
          </Button>
          {EH_CONVERSA.test(m.abrir) && (
            <a
              href={m.abrir}
              data-foco-inicial
              onClick={() => setAbriu(true)}
              className={cn(buttonVariants(), BOTAO_DO_PE)}
              {...(porOnde === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
            >
              Abrir o {pelo}
              {porOnde === 'whatsapp' && <span className="sr-only"> (abre em outra aba)</span>}
            </a>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p role="status" className="break-words">
          {m.feito}
        </p>
        <Dica>O pedido fica anotado na gaveta de cada pessoa, com o dia. O texto da mensagem não fica guardado.</Dica>
        {avisado && !abriu && (
          <Faixa tom="warn" titulo="A conversa ainda não abriu" aoVivo>
            Sem abrir e apertar enviar, a clínica não recebe nada.
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}

export function MarcarNaClinica({ pessoas, voltarPara, aoFechar, aoMudar }: { pessoas: readonly string[]; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const id = useId();
  const envio = useEnvio();
  const quem = useRef([...pessoas]).current;
  const ler = useRef(soAMaisNova()).current;
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [p, setP] = useState<PedidoNaTela | null>(null);
  const [dia, setDia] = useState('');
  const [lendo, setLendo] = useState(true);
  const [falha, setFalha] = useState('');
  const [escrito, setEscrito] = useState('');
  const [mandado, setMandado] = useState<PedidoMandado | null>(null);

  const carregar = useCallback(
    (escolhido?: string) => {
      setLendo(true);
      setFalha('');
      void ler(
        () => apiSaude.marcar(quem, escolhido),
        (agora) => {
          setP(agora);
          setDia(agora.dia);
        },
        (e) => setFalha(handleApiError(e, 'Não consegui montar a mensagem agora. Nada foi mandado.')),
        () => setLendo(false),
      );
    },
    [ler, quem],
  );
  useEffect(() => {
    carregar();
    return () => {
      clearTimeout(espera.current);
      ler.invalidar();
    };
  }, [carregar, ler]);

  const trocarODia = (novo: string) => {
    setDia(novo);
    clearTimeout(espera.current);
    ler.invalidar();
    const cabe = !!p && diaCabe({ min: p.de, max: p.ate }, novo);
    setLendo(cabe);
    if (cabe) espera.current = setTimeout(() => carregar(novo), ESPERA);
  };

  if (mandado && p?.clinica) return <MensagemPronta m={mandado} porOnde={p.clinica.porOnde} aoFechar={aoFechar} />;

  // Só sai a mensagem que está na tela: a do dia escolhido, já lida.
  const pronto = !!p && !p.falta && !lendo && !falha && dia === p.dia && confirmouEscrevendo('enviar', p.numero, escrito);
  const enviar = () => {
    if (!p || !pronto) return;
    const oQue = { pessoas: quem, dia: p.dia, versao: p.versao };
    void envio.mandar(
      oQue,
      (pedido) => apiSaude.mandar({ ...oQue, confirmacao: escrito.trim(), pedido }),
      (r) => {
        setMandado(r);
        aoMudar();
      },
      (e) => {
        const agora = doErro<{ pedido: PedidoNaTela }>(e).pedido;
        // Outra mensagem saiu antes, ou alguém mudou: a de agora entra no lugar, com o número dela, e a pessoa escreve de novo.
        if (e.code === 'PEDIDO_MUDOU' && agora) {
          ler.invalidar();
          setP(agora);
          setDia(agora.dia);
          setEscrito('');
        }
        if (e.status === 404) aoMudar();
        return false;
      },
    );
  };

  return (
    <QuadroDoEnvio titulo="Marcar o exame" confirmar="Mandar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-4 focus:outline-none" tabIndex={-1} data-foco-inicial aria-busy={lendo}>
        {!p && lendo && (
          <>
            <p className="sr-only" role="status">
              Montando a mensagem…
            </p>
            <SkeletonList rows={3} />
          </>
        )}
        {p && (
          <>
            {p.clinica && (
              <p className="break-words">
                Sai para a <b>{p.clinica.nome}</b>, pelo seu {p.clinica.porOnde === 'whatsapp' ? 'WhatsApp' : 'e-mail'}.
              </p>
            )}
            {p.falta && (
              <Faixa tom="warn">
                {p.falta.texto} {p.falta.rota && <LinkDoRegem onde={{ texto: 'Abrir os ajustes', rota: p.falta.rota }} />}
              </Faixa>
            )}
            <CampoDoDia id={`${id}-dia`} campo={{ rotulo: 'Que dia', min: p.de, max: p.ate }} valor={dia} aoMudar={trocarODia} />
            {!falha && (
              <div className={cn('space-y-3', (lendo || dia !== p.dia) && 'opacity-60')}>
                <div className="rounded-md bg-secondary px-3 py-2">
                  <b className="block">A mensagem</b>
                  <p className="whitespace-pre-wrap break-words" data-mensagem={p.dia}>
                    {p.mensagem}
                  </p>
                </div>
                <Dica>{p.dica} O CPF a pessoa leva.</Dica>
              </div>
            )}
          </>
        )}
        {falha && <Falhou msg={falha} tentar={() => carregar(p ? dia : undefined)} />}
        {p && !p.falta && <EscrevaParaConfirmar id={`${id}-frase`} verbo="enviar" para="mandar" numero={p.numero} valor={escrito} aoMudar={setEscrito} aoEnviar={enviar} />}
      </div>
    </QuadroDoEnvio>
  );
}
