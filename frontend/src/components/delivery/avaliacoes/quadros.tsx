'use client';

import Link from 'next/link';
import { Faixa, Quadro } from '@/components/prazos-pessoas/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import {
  avisoDoIfood,
  nomeDaLinha,
  notaEscrita,
  oQueSeFezDoMotivo,
  resumoDoGoogle,
  SEM_LEITURA_DO_IFOOD,
  type EstadoDoGoogle,
  type MotivoQueSeRepete,
  type TelaDasAvaliacoes,
} from '@/lib/avaliacoes';
import { Estrelas } from './estrelas';

// O ALTO DE DELIVERY › AVALIAÇÕES (protótipo `mockups/regem-avaliacoes-e-clientes.html`): o que vence antes, o que pede a pessoa, a nota de cada
// lugar e o lugar que não respondeu. O texto e a ordem são do servidor.

/** Uma linha dos quadros: o que é, a frase, e o que se faz ou o número. */
export function LinhaDoQuadro({ titulo, texto, children }: { titulo: React.ReactNode; texto?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <span className="min-w-0 flex-1 basis-52">
        <b className="block break-words text-sm">{titulo}</b>
        {texto && <span className={`block break-words text-sm ${texto2}`}>{texto}</span>}
      </span>
      {children}
    </li>
  );
}
const DE_LINHA = 'h-auto min-h-10 whitespace-normal';

/** As estrelas só valem para nota inteira: a do iFood pode vir em 4,5, e aí o número diz. */
export function NotaDaAvaliacao({ nota }: { nota: number | null }) {
  if (nota === null) return <span className="text-sm">Sem nota</span>;
  return Number.isInteger(nota) ? <Estrelas nota={nota} /> : <span className="whitespace-nowrap text-sm font-semibold">{`N${notaEscrita(nota).slice(1)}`}</span>;
}

/** O lugar que não respondeu, e a avaliação que vence antes de todas. */
export function Faixas({ t, tentando, aoTentar }: { t: TelaDasAvaliacoes; tentando: boolean; aoTentar: () => void }) {
  const ifood = avisoDoIfood(t.leituras.ifood, t.hoje);
  const { faixa } = t;
  return (
    <>
      {ifood && (
        <Faixa tom="crit" titulo={ifood.titulo}>
          <span className="block">{ifood.texto}</span>
          {ifood.tentar && t.podePublicar && (
            <Button type="button" size="sm" variant="outline" className="mt-2" disabled={tentando} onClick={aoTentar}>
              Tentar de novo
            </Button>
          )}
        </Faixa>
      )}
      {faixa?.vence && (
        <Faixa tom={faixa.vence === 'hoje' ? 'crit' : 'warn'} titulo={`A ${faixa.nota === null ? 'avaliação' : notaEscrita(faixa.nota)} do iFood vence ${faixa.vence}`}>
          {faixa.pronta && 'A resposta já está escrita. '}
          {faixa.pronta ? 'Depois disso, o iFood não aceita mais.' : 'Depois disso, o iFood não aceita mais resposta.'}
        </Faixa>
      )}
    </>
  );
}

/** Neste quadro, só o começo da fala comprida: ela inteira está na gaveta, e o prazo ao lado não some embaixo dela. */
const NO_QUADRO = 120;
const comeco = (texto: string): string => {
  const letras = [...texto];
  return letras.length > NO_QUADRO ? `${letras.slice(0, NO_QUADRO).join('').trimEnd()}…` : texto;
};

export function OQuePede({ t, aoAbrir, aoVerMotivo }: { t: TelaDasAvaliacoes; aoAbrir: (id: string) => void; aoVerMotivo: (m: MotivoQueSeRepete) => void }) {
  const responder = t.contagem.responder;
  // O que a pessoa deixou para depois não pede nada: volta sozinho se aparecer mais uma.
  const motivos = t.motivos.filter((m) => m.estado !== 'quieto');
  return (
    <Quadro titulo="O que pede você">
      {t.pedem.length + motivos.length === 0 ? (
        <p className="text-sm">Nada agora. Quando uma nota pedir resposta, ela aparece aqui.</p>
      ) : (
        <ul className="divide-y divide-border">
          {t.pedem.map((a) => (
            <LinhaDoQuadro key={a.id} titulo={a.chamada} texto={[a.texto ? comeco(a.texto) : 'Só a nota.', a.vence ? `Vence ${a.vence}.` : ''].filter(Boolean).join(' ')}>
              <Button type="button" size="sm" variant="outline" className={DE_LINHA} aria-label={`Ver: ${nomeDaLinha(a)}`} onClick={() => aoAbrir(a.id)}>
                Ver
              </Button>
            </LinhaDoQuadro>
          ))}
          {motivos.map((m) => (
            <LinhaDoQuadro key={`${m.motivo}-${m.lojaId ?? ''}`} titulo={m.titulo} texto={m.estado === 'olhando' ? oQueSeFezDoMotivo(m) : m.texto}>
              <Button type="button" size="sm" variant="outline" className={DE_LINHA} aria-label={`Ver a ideia: ${m.titulo}`} onClick={() => aoVerMotivo(m)}>
                Ver a ideia
              </Button>
            </LinhaDoQuadro>
          ))}
        </ul>
      )}
      {t.pedem.length > 0 && responder > t.pedem.length && <p className={`text-sm ${texto2}`}>São {responder} esperando resposta. As outras estão na lista abaixo.</p>}
    </Quadro>
  );
}

const quantas = (n: number): string => (n ? `${n} ${n === 1 ? 'avaliação' : 'avaliações'} em 90 dias` : 'Nenhuma avaliação em 90 dias');
const Media = ({ media }: { media: string }) => (media ? <span className="font-mono text-2xl font-bold">{media}</span> : null);
const BOTAO_DO_GOOGLE: Readonly<Record<Exclude<EstadoDoGoogle, 'esperando' | 'parada'>, string>> = { nenhuma: 'Ligar o Google', pede: 'Resolver', ligado: 'Ver o Google' };

export function NotaDeCadaLugar({ t, aoVerGoogle }: { t: TelaDasAvaliacoes; aoVerGoogle: () => void }) {
  const { regem, ifood } = t.medias;
  const doIfood = SEM_LEITURA_DO_IFOOD[t.leituras.ifood.situacao];
  const google = resumoDoGoogle(t.leituras.google);
  // Só o presidente liga: para os outros, sem nada ligado, não há o que abrir. A que já está ligada se abre mesmo com o Google em espera, para
  // o presidente poder desligar.
  const abre = t.leituras.google.lojas.some((l) => l.situacao !== 'desligado') || (t.podeLigarGoogle && google.estado === 'nenhuma');
  return (
    <Quadro titulo="A nota de cada lugar">
      <ul className="divide-y divide-border">
        <LinhaDoQuadro titulo="Regem" texto={quantas(regem.avaliacoes)}>
          <Media media={regem.media} />
        </LinhaDoQuadro>
        <LinhaDoQuadro
          titulo="iFood"
          texto={
            <>
              {ifood.avaliacoes || !doIfood ? quantas(ifood.avaliacoes) : doIfood}
              {t.leituras.ifood.situacao === 'desligado' && (
                <Link href="/delivery/configuracoes?aba=atendimento" className="ml-1 inline-block min-h-6 underline underline-offset-2">
                  Ligar em Delivery › Configurações › Atendimento
                </Link>
              )}
            </>
          }
        >
          <Media media={ifood.media} />
        </LinhaDoQuadro>
        <LinhaDoQuadro titulo="Google" texto={google.texto}>
          {abre && (
            <Button type="button" size="sm" variant="outline" className={DE_LINHA} onClick={aoVerGoogle}>
              {google.estado === 'esperando' || google.estado === 'parada' || !t.podeLigarGoogle ? 'Ver o Google' : BOTAO_DO_GOOGLE[google.estado]}
            </Button>
          )}
        </LinhaDoQuadro>
      </ul>
      <p className={`break-words text-sm ${texto2}`}>O convite para avaliar no Google vai só para quem deu nota 5 ao pedido.</p>
    </Quadro>
  );
}
