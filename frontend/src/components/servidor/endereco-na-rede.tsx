'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { conexaoDoCartao, datasDoCartao, enderecoDosPcs, redeDaResposta, type RedeNaTela } from '@/lib/endereco-na-rede';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { INTERVALO_DA_SAUDE_MS } from '@/lib/servidor-local';
import { leituraDoCartao } from '@/lib/servidor-painel';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Endereço do servidor da loja na rede (conexão PC ↔ servidor, parte 1 — protótipo aprovado em 20/10/2026,
// mockups/regem-conexao-servidor.html peça 1). Os PCs acham o servidor pelo nome regem.local; quando a rede
// não resolve o nome, o dono digita o IP numa emergência. O roteador pode dar outro IP ao servidor quando
// ele reinicia: o cartão mostra o IP de antes e ensina a fixar o IP no roteador (com o MAC).
// No servidor da loja lê `GET /edge/rede`; na nuvem, o que o servidor informou na batida
// (`minha-loja/servidor` → `rede`) — dá para ver o IP pelo celular.
// A parte pura (o endereço da resposta, EDGE-R1-125; as datas no fuso da loja, EDGE-R1-112; a conexão com a idade da leitura,
// EDGE-R1-109) fica em `lib/endereco-na-rede.ts`.

const NO_EDGE = process.env.NEXT_PUBLIC_EDGE === '1';

// EDGE-R1-112: o fuso da LOJA que a resposta traz; EDGE-R1-109: a última medição que o servidor mandou à nuvem (desde quando
// ele está sem sinal).
type Leitura = { rede: RedeNaTela | null; pcs: number; online: boolean; fuso: unknown; ultimoSinal: unknown };

/** Lê o endereço: no servidor da loja, a API local; na nuvem, a última batida. `sem-servidor` = a empresa não tem servidor. */
async function lerEndereco(): Promise<Leitura | 'sem-servidor'> {
  // EDGE-R1-125: o nome e as portas da resposta valem também sem o IPv4 medido (antes o cartão descartava a resposta e
  // mandava copiar a 3001 fixa).
  if (NO_EDGE) {
    const r: any = await api.edgeRede();
    return { rede: redeDaResposta(r), pcs: Number(r?.pcsConectados ?? 0), online: true, fuso: r?.fuso, ultimoSinal: null };
  }
  const s: any = await api.meuServidor();
  if (!s?.instalado) return 'sem-servidor';
  return {
    rede: redeDaResposta(s.rede),
    pcs: Number(s.pcsConectados ?? 0),
    online: !!s.online,
    fuso: s.fuso,
    ultimoSinal: s.medicao?.em ?? null,
  };
}

function copiar(valor: string) {
  try {
    navigator.clipboard.writeText(valor).then(
      () => toast.success('Copiado.'),
      () => toast.error('Não deu para copiar. Selecione o texto e use Ctrl+C.'),
    );
  } catch {
    toast.error('Não deu para copiar. Selecione o texto e use Ctrl+C.');
  }
}

function Linha({ rotulo, valor, ajuda, copia }: { rotulo: string; valor: React.ReactNode; ajuda?: React.ReactNode; copia?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-b border-border py-3 sm:grid-cols-[minmax(150px,210px)_minmax(0,1fr)_auto]">
      <dt className="col-span-2 text-sm font-semibold text-secondary-foreground sm:col-span-1">{rotulo}</dt>
      <dd className="min-w-0">
        <span className="break-words font-mono text-sm font-bold">{valor}</span>
        {ajuda && <p className="mt-0.5 text-xs text-secondary-foreground">{ajuda}</p>}
      </dd>
      {copia ? (
        <Button type="button" variant="outline" size="sm" onClick={() => copiar(copia)} aria-label={`Copiar ${rotulo.toLowerCase()}`}>
          Copiar
        </Button>
      ) : (
        <span aria-hidden="true" />
      )}
    </div>
  );
}

export function EnderecoNaRede() {
  const [leitura, setLeitura] = useState<Leitura | 'sem-servidor' | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  // A hora da leitura (fora do primeiro render — V35): quando a resposta na tela chegou.
  const [lidoEm, setLidoEm] = useState(0);
  // EDGE-R1-109: o instante ATUAL, renovado a cada volta do relógio da releitura — com o painel aberto, a idade da leitura conta
  // até agora (antes, uma leitura só: 11 min depois o cartão ainda dizia "PCs conectados agora: 3").
  const [agora, setAgora] = useState(0);

  // Só a leitura mais nova pinta (V64); a falha da releitura NÃO apaga a última leitura conhecida — o cartão a mantém, com o
  // aviso e a hora dela (o mesmo do cartão da saúde).
  const ler = useRef(
    leituraDoCartao(
      lerEndereco,
      (l) => {
        const em = Date.now();
        setLeitura(l);
        setErro('');
        setLidoEm(em);
        setAgora(em);
      },
      (e) => {
        setErro(e instanceof Error ? e.message : 'Erro ao consultar o servidor');
        setAgora(Date.now());
      },
    ),
  ).current;
  const carregar = useCallback(async () => {
    setCarregando(true);
    await ler();
    setCarregando(false);
  }, [ler]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  // EDGE-R1-109: relê de minuto em minuto com a aba visível; oculta, para; ao voltar, lê na hora (V102).
  useEffect(
    () =>
      lerComAbaVisivel(() => {
        setAgora(Date.now());
        void ler({ seLivre: true });
      }, INTERVALO_DA_SAUDE_MS),
    [ler],
  );

  if (leitura === 'sem-servidor') return null;
  if (!leitura) {
    if (carregando || !erro) return <Card className="p-6 lg:col-span-3"><SkeletonList rows={3} /></Card>;
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-6 lg:col-span-3">
        <p className="text-sm" role="alert"><b>Não deu para ver o endereço do servidor agora.</b> {erro}</p>
        <Button type="button" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button>
      </Card>
    );
  }

  const { rede, pcs, online } = leitura;
  const agoraMs = Math.max(agora, lidoEm);
  // EDGE-R1-112: a medição e a troca de IP no fuso da LOJA, com o nome dele (antes, no fuso do navegador).
  const datas = datasDoCartao(rede, leitura.fuso, agoraMs);
  // EDGE-R1-109: "agora" só com a leitura recente; o servidor sem sinal diz desde quando.
  const conexao = conexaoDoCartao({ noEdge: NO_EDGE, online, pcs, fuso: leitura.fuso, ultimoSinal: leitura.ultimoSinal }, lidoEm, agoraMs);
  const titulo = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-display text-lg font-bold">Endereço na rede</h2>
        <p className="max-w-prose text-sm text-secondary-foreground">
          Os PCs da loja encontram o servidor pelo nome. Se um PC não achar, use o IP numa emergência.
        </p>
      </div>
      {conexao.selo === 'respondendo' ? (
        <span className="rounded-full bg-ok/15 px-2 py-0.5 text-xs font-medium">● respondendo</span>
      ) : conexao.selo === 'informado' ? (
        <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
          informado {datas.medidoTxt ?? 'pelo servidor'}
        </span>
      ) : conexao.selo === 'sem_sinal' ? (
        <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium">○ servidor sem sinal</span>
      ) : (
        <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">◌ sem leitura recente</span>
      )}
    </div>
  );
  // EDGE-R1-109: a releitura falhou — fica a última leitura conhecida, com a hora dela (não some nem finge que é de agora).
  const avisoDaLeitura = erro ? (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm" role="alert">
      <p className="min-w-0">
        <b>Não deu para atualizar o endereço do servidor agora.</b> {erro}
        {conexao.lidaTxt ? ` O que aparece é a leitura de ${conexao.lidaTxt} (${datas.nomeDoFuso}).` : ''}
      </p>
      <Button type="button" variant="outline" onClick={() => void carregar()}>Tentar de novo</Button>
    </div>
  ) : null;

  // Servidor numa versão que ainda não manda o endereço (ou sem medição ainda): o padrão do instalador.
  if (!rede)
    return (
      <Card className="p-6 lg:col-span-3">
        {titulo}
        {avisoDaLeitura}
        <p className="mt-4 text-sm">
          O servidor da loja ainda não informou o endereço dele. Ele passa a informar depois da próxima atualização do servidor.
          Até lá, os PCs continuam usando <span className="font-mono font-bold">{enderecoDosPcs(null)}</span>.
        </p>
      </Card>
    );

  const endereco = enderecoDosPcs(rede);
  const desde = datas.desdeTxt;
  const roteador = rede.gateway ?? '192.168.0.1';
  // Sem sinal ou com a leitura velha, o IP é o último que se leu, não o "de agora" (protótipo, peça 1: "Último IP informado").
  const ipDeAgora = !conexao.semSinal && conexao.recente;

  return (
    <Card className="p-6 lg:col-span-3">
      {titulo}
      {avisoDaLeitura}

      <dl className="mt-4 border-t border-border">
        <Linha
          rotulo="Endereço para os PCs"
          valor={<>https://<wbr />{rede.nome}<wbr />:{rede.portas.app}</>}
          ajuda="O instalador já usa este nome. Ele não muda quando o roteador troca o IP."
          copia={endereco}
        />
        <Linha
          rotulo={ipDeAgora ? 'IP do servidor agora' : 'Último IP informado'}
          valor={rede.ip ?? 'não encontrado agora'}
          ajuda={
            !rede.ip ? (
              'O servidor não achou um IP dele na rede agora: confira o cabo ou o Wi-Fi do PC servidor. Os PCs da loja usam o endereço acima.'
            ) : !ipDeAgora ? (
              <>
                {datas.medidoTxt ? `Informado pelo servidor ${datas.medidoTxt} (${datas.nomeDoFuso}). ` : ''}Se o servidor foi reiniciado
                depois disso, o IP pode ter mudado.
              </>
            ) : desde && rede.anterior ? (
              <>
                Desde {desde} ({datas.nomeDoFuso}). Antes era <span className="font-mono">{rede.anterior}</span>: o roteador trocou o IP
                quando o servidor reiniciou.
              </>
            ) : (
              'Use numa emergência, se um PC não achar o servidor pelo nome.'
            )
          }
          copia={rede.ip ?? undefined}
        />
        {rede.gateway && <Linha rotulo="Roteador" valor={rede.gateway} />}
        {rede.maquina && <Linha rotulo="Nome do PC servidor" valor={rede.maquina} />}
        {rede.mac && <Linha rotulo="Placa de rede (MAC)" valor={rede.mac} ajuda="É o que o roteador pede para fixar o IP." copia={rede.mac} />}
        <Linha
          rotulo="Portas"
          valor={`${rede.portas.app} · ${rede.portas.api}`}
          ajuda={`${rede.portas.app} é o app; ${rede.portas.api} é por onde as estações, o ponto e o KDS falam.`}
        />
      </dl>
      {/* EDGE-R1-112: o fuso das datas fica escrito (o mesmo jeito do cartão da saúde). */}
      {datas.medidoTxt && (
        <p className="mt-2 text-xs text-secondary-foreground">
          Medição de {datas.medidoTxt} ({datas.nomeDoFuso}).
        </p>
      )}

      {rede.outros.length > 0 && (
        <p className="mt-3 text-xs text-secondary-foreground">
          Outros endereços desta máquina:{' '}
          {rede.outros.map((o, i) => (
            <span key={o.ip}>
              {i > 0 && ', '}
              <span className="font-mono">{o.ip}</span> ({o.interface})
            </span>
          ))}
          . Os PCs da loja não usam estes.
        </p>
      )}

      {/* EDGE-R1-109: sem sinal, a faixa fica no lugar dos PCs (protótipo, peça 1); "agora" só com a leitura recente. */}
      {conexao.semSinal ? (
        <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
          <p>
            <b>O servidor não manda sinal {conexao.ultimoSinalTxt ? `desde ${conexao.ultimoSinalTxt} (${datas.nomeDoFuso})` : 'agora'}.</b>{' '}
            Confira se o PC servidor está ligado e com internet. A loja continua vendendo no servidor se ele estiver ligado; esta tela
            só não recebe as notícias dele.
          </p>
        </div>
      ) : conexao.pcs ? (
        <p className="mt-3 text-sm">
          <b>{conexao.pcs}</b> ·{' '}
          <Link href="/equipamentos" className="underline underline-offset-2">ver em Equipamentos</Link>
        </p>
      ) : null}

      {/* Sem o IP medido não há o que reservar no roteador (EDGE-R1-125: o cartão aparece mesmo assim, com o endereço). */}
      {rede.ip && (
        <details className="mt-4 rounded-lg border border-border bg-secondary/40">
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
            Fixar o IP no roteador <span className="ml-1 rounded-full bg-ok/15 px-2 py-0.5 text-xs font-medium">recomendado</span>
          </summary>
          <div className="space-y-2 px-4 pb-3 text-sm">
            <ol className="list-decimal space-y-1 pl-5">
              <li>
                Num PC da loja, abra o navegador e digite <span className="font-mono font-bold">{roteador}</span>
                {rede.gateway ? ' (o endereço do roteador).' : ' (o endereço mais comum de roteador; se não abrir, tente 192.168.1.1).'}
              </li>
              <li>Entre com o usuário e a senha do roteador. Costumam estar na etiqueta embaixo dele.</li>
              <li>
                Procure a opção <b>DHCP</b> e, dentro dela, <b>Reserva de endereço</b>. Conforme a marca, ela aparece como
                &quot;IP fixo&quot;, &quot;Address Reservation&quot; ou &quot;Static Lease&quot;.
              </li>
              <li>
                Adicione uma reserva com o MAC <span className="font-mono font-bold">{rede.mac ?? '(o MAC acima)'}</span> e o IP{' '}
                <span className="font-mono font-bold">{rede.ip}</span>.
              </li>
              <li>Salve. O servidor passa a voltar sempre com o mesmo IP, mesmo depois de reiniciar.</li>
            </ol>
            <p className="text-xs text-secondary-foreground">
              Para conferir: reinicie o roteador; depois que a internet voltar, este cartão continua mostrando{' '}
              <span className="font-mono">{rede.ip}</span>.
            </p>
          </div>
        </details>
      )}
    </Card>
  );
}
