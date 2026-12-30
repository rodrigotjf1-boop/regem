'use client';

import { useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiPacote } from '@/lib/api-pacote-contador';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { comoChamarCada, SEM_FILTRO, soOMes, type FiltroDoMes, type MesDoPresidente, type MesNaTela, type ParteId } from '@/lib/pacote-contador';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou } from '../contas/leitura';
import { BOTAO_DO_PE, Faixa } from '../contas/pecas';
import { useBaixarOMes } from './baixar';
import { GavetaComoOContadorVe } from './como-o-contador-ve';
import { Cobrar, Mandar, MandarCorrecao, MandarLink, Pedir, Responder, type Volta } from './dialogos';
import { GavetaDaParte } from './gaveta-da-parte';
import { GavetaSemNota } from './gaveta-sem-nota';
import { FiltrosDasPartes, ListaDasPartes, type AFiltragem } from './lista-das-partes';
import { PrimeiraVez } from './pessoas';
import { ASomaBate, AsFaixas, OQuePerguntou, PorCanal, QuemRecebeu } from './quadros';
import { OQueOEscritorioMandou } from './que-chegou';

// O PACOTE DO MÊS (protótipo `mockups/regem-pacote-do-contador.html`; PC-1 a PC-13). O presidente vê a empresa inteira: o que falta, se a soma bate, cada parte e, depois do
// envio, em que pé está cada pessoa do escritório e o que ela mandou de volta. O gerente vê só o que falta da loja dele, sem valor e sem o envio. Quem decide é o servidor. Uma gaveta ou um diálogo por
// vez: o que se abre de dentro de uma gaveta fecha a gaveta.

const NAO_MONTOU = 'Não consegui montar o pacote agora. Nada foi mandado, e o mês continua como estava.';
const IMPEDE = 'pacote-impede';
const mesmoFiltro = (a: FiltroDoMes, b: FiltroDoMes): boolean => (Object.keys(SEM_FILTRO) as (keyof FiltroDoMes)[]).every((k) => a[k] === b[k]);

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; msg: string }
  /** `filtro`: aquele com que a lista foi LIDA (V64). `velha`: a releitura falhou, e o que aparece é de antes. */
  | { tipo: 'pronto'; dados: MesNaTela; filtro: FiltroDoMes; velha?: string };
type AGaveta = { qual: 'parte'; id: ParteId; nome: string } | { qual: 'semNota' } | { qual: 'comoVe' };
type Decisao = { qual: 'mandar' | 'pedir' | 'corrigir' } | { qual: 'cobrar' | 'link' | 'responder'; id: string };

function NaoMontou({ msg, tentar }: { msg: string; tentar: () => void }) {
  return (
    <Card className="p-4">
      <Falhou msg={msg} tentar={tentar} />
    </Card>
  );
}

/** Como chamar quem está no mês: quem recebeu, quem ainda não recebeu e quem escreveu. */
const comoChamar = (d: MesDoPresidente) =>
  comoChamarCada([...(d.mandado?.pessoas ?? []), ...(d.mandado?.faltaMandar ?? []), ...d.perguntas.map((p) => ({ id: p.pessoaId, nome: p.nome }))]);

/** O diálogo aberto, sempre com o mês de agora. Nulo: o assunto dele já não está no mês. */
function ADecisao({ d, decisao, volta }: { d: MesDoPresidente; decisao: Decisao; volta: Volta }) {
  const chamar = comoChamar(d);
  switch (decisao.qual) {
    case 'mandar':
      return d.envio && <Mandar mes={d} envio={d.envio} {...volta} />;
    case 'pedir':
      return d.pedir && <Pedir mes={d} pedir={d.pedir} {...volta} />;
    case 'corrigir':
      return d.correcao && <MandarCorrecao mes={d} correcao={d.correcao} mudou={d.mudou} {...volta} />;
    case 'cobrar': {
      const p = d.mandado?.pessoas.find((x) => x.id === decisao.id);
      return p?.cobrar && <Cobrar key={p.id} mes={d} pessoa={p} cobrar={p.cobrar} nome={chamar(p.id)} {...volta} />;
    }
    case 'link': {
      const p = d.mandado?.pessoas.find((x) => x.id === decisao.id);
      if (p?.outro) return <MandarLink key={p.id} mes={d} pessoa={p} partes={p.outro.partes} frase={p.outro.frase} primeiro={false} pedePin={p.outro.pedePin} {...volta} />;
      const novo = d.mandado?.faltaMandar.find((x) => x.id === decisao.id);
      return novo && <MandarLink key={novo.id} mes={d} pessoa={novo} partes={novo.partes} frase={novo.frase} primeiro pedePin {...volta} />;
    }
    case 'responder': {
      const p = d.perguntas.find((x) => x.id === decisao.id && !x.resposta);
      return p && <Responder key={p.id} mes={d} pergunta={p} nome={chamar(p.pessoaId)} {...volta} />;
    }
  }
}
/** O assunto do diálogo ainda está no mês? Sem isto, um diálogo esquecido voltaria sozinho numa leitura seguinte. */
function temAssunto(d: MesDoPresidente, x: Decisao): boolean {
  switch (x.qual) {
    case 'mandar':
      return !!d.envio;
    case 'pedir':
      return !!d.pedir;
    case 'corrigir':
      return !!d.correcao;
    case 'responder':
      return d.perguntas.some((p) => p.id === x.id && !p.resposta);
    case 'cobrar':
      return !!d.mandado?.pessoas.some((p) => p.id === x.id && p.cobrar);
    case 'link':
      return !!d.mandado && (d.mandado.pessoas.some((p) => p.id === x.id && p.outro) || d.mandado.faltaMandar.some((p) => p.id === x.id));
  }
}

/** Os botões do pé: o que dá para fazer com o mês agora. */
function OQueFazer({ d, aoDecidir, aoVer }: { d: MesDoPresidente; aoDecidir: (x: Decisao) => void; aoVer: () => void }) {
  const { baixando, baixar } = useBaixarOMes();
  const chamar = comoChamar(d);
  const faltando = d.situacao === 'falta';
  const temQuem = !!(d.mandado?.pessoas ?? d.envio?.pessoas)?.length;
  return (
    <div className="flex flex-wrap gap-2">
      {d.envio && (
        <Button
          type="button"
          variant={faltando ? 'outline' : 'default'}
          className={BOTAO_DO_PE}
          disabled={!!d.envio.impede}
          aria-describedby={d.envio.impede ? IMPEDE : undefined}
          onClick={() => aoDecidir({ qual: 'mandar' })}
        >
          {faltando ? 'Mandar assim mesmo' : 'Mandar com o PIN'}
        </Button>
      )}
      {d.pedir && d.pedir.para.length > 0 && (
        <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ qual: 'pedir' })}>
          Pedir à gerência
        </Button>
      )}
      {d.correcao && (
        <Button type="button" className={BOTAO_DO_PE} onClick={() => aoDecidir({ qual: 'corrigir' })}>
          Mandar a correção
        </Button>
      )}
      {d.mandado?.pessoas
        .filter((p) => p.cobrar?.pode)
        .map((p) => (
          <Button key={p.id} type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ qual: 'cobrar', id: p.id })}>
            Cobrar {chamar(p.id)}
          </Button>
        ))}
      {temQuem && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoVer}>
          Ver como o contador vê
        </Button>
      )}
      {!d.mandado && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={baixando} onClick={() => baixar(d.mes)}>
          {baixando ? 'Montando o arquivo…' : 'Baixar tudo'}
        </Button>
      )}
    </div>
  );
}

/** O que só o presidente vê no alto: o que o impede de mandar, em que pé está cada pessoa, e a soma. */
function OAltoDoPresidente({ d, aoAjustes, aoDecidir, aoVerSemNota }: { d: MesDoPresidente; aoAjustes: () => void; aoDecidir: (x: Decisao) => void; aoVerSemNota: () => void }) {
  return (
    <>
      {d.envio?.impede && (
        <div id={IMPEDE}>
          <Faixa tom="aviso" titulo="Ainda não dá para mandar">
            <p>{d.envio.impede.frase}</p>
            {d.envio.impede.code === 'SEM_QUEM_RECEBA' && (
              <Button type="button" size="sm" variant="outline" className="mt-2" onClick={aoAjustes}>
                Ver quem recebe
              </Button>
            )}
          </Faixa>
        </div>
      )}
      {d.mandado && (
        <div className={cn('grid grid-cols-1 items-start gap-4', d.perguntas.length > 0 && 'xl:grid-cols-2')}>
          <QuemRecebeu mandado={d.mandado} chamar={comoChamar(d)} aoMandarLink={(id) => aoDecidir({ qual: 'link', id })} />
          {d.perguntas.length > 0 && <OQuePerguntou perguntas={d.perguntas} aoResponder={(id) => aoDecidir({ qual: 'responder', id })} />}
        </div>
      )}
      {d.soma && (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <ASomaBate soma={d.soma} aoVerSemNota={aoVerSemNota} />
          <PorCanal mes={soOMes(d.nome)} soma={d.soma} />
        </div>
      )}
    </>
  );
}

export function OMes({ mes, aoSaber, aoAjustes, aoConferir }: {
  /** Nulo: o último que fechou. */
  mes: string | null;
  /** O nome do mês, para a parte da tela que o mostra. */
  aoSaber: (nome: string) => void;
  aoAjustes: () => void;
  aoConferir: (id: string) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [f, setF] = useState<FiltroDoMes>(SEM_FILTRO);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [gaveta, setGaveta] = useState<AGaveta | null>(null);
  const [decisao, setDecisao] = useState<Decisao | null>(null);
  const ler = useRef(soAMaisNova()).current;
  // Os quadros e os filtros da última leitura boa continuam na tela quando uma leitura falha.
  const base = useRef<MesNaTela | null>(null);

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === texto.trim() ? a : { ...a, busca: texto.trim() })), 300);
    return () => clearTimeout(t);
  }, [texto]);
  useEffect(() => {
    setLendo(true);
    void ler(
      () => apiPacote.mes(mes, f),
      (dados) => {
        base.current = dados;
        setEstado({ tipo: 'pronto', dados, filtro: f });
      },
      (e) => {
        const msg = handleApiError(e, NAO_MONTOU);
        setEstado((antes) => (antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
      () => setLendo(false),
    );
  }, [ler, mes, f, vez]);
  useEffect(() => () => ler.invalidar(), [ler]);
  const recarregar = () => {
    ler.invalidar();
    setVez((n) => n + 1);
  };

  const conhecido = estado.tipo === 'pronto' ? estado.dados : base.current;
  const nome = conhecido?.nome;
  useEffect(() => {
    if (nome) aoSaber(nome);
  }, [aoSaber, nome]);
  const doPresidente = conhecido?.quem === 'presidente' ? conhecido : null;
  const semAssunto = !!decisao && !!doPresidente && !temAssunto(doPresidente, decisao);
  useEffect(() => {
    if (semAssunto) setDecisao(null);
  }, [semAssunto]);

  if (!conhecido)
    return estado.tipo === 'erro' ? (
      <NaoMontou msg={estado.msg} tentar={recarregar} />
    ) : (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Montando o pacote…
        </p>
        <SkeletonList rows={6} />
      </div>
    );

  const filtragem: AFiltragem = {
    f,
    texto,
    aoEscrever: setTexto,
    aoMudar: (campos) => setF((a) => ({ ...a, ...campos })),
    aoLimpar: () => {
      setTexto('');
      setF(SEM_FILTRO);
    },
  };
  const decidir = (x: Decisao) => {
    setGaveta(null);
    setDecisao(x);
  };
  const volta: Volta = {
    aoFechar: () => setDecisao(null),
    aoLer: () => {
      setDecisao(null);
      recarregar();
    },
    // O servidor mandou o mês como está agora, inteiro: a tela passa a mostrar esse, e o diálogo continua aberto com a prévia nova.
    aoMudou: (agora) => {
      const novo = agora as MesNaTela | undefined;
      if (novo?.quem !== 'presidente' || novo.mes !== conhecido.mes) return false;
      ler.invalidar();
      setLendo(false);
      filtragem.aoLimpar();
      base.current = novo;
      setEstado({ tipo: 'pronto', dados: novo, filtro: SEM_FILTRO });
      return true;
    },
  };
  const verSemNota = () => setGaveta({ qual: 'semNota' });
  const primeiraVez = conhecido.situacao === 'primeira_vez';
  return (
    <div className="space-y-4">
      <p className={`break-words text-sm ${texto2}`}>{conhecido.quem === 'gerente' ? `${conhecido.nome} · ${conhecido.topo}` : conhecido.topo}</p>
      {estado.tipo === 'pronto' && estado.velha && <NaoMontou msg={`${estado.velha} O que aparece é da leitura de antes.`} tentar={recarregar} />}
      {doPresidente?.avisos.map((a) => (
        <Faixa key={`${a.pessoaId} ${a.titulo}`} tom={a.tom === 'erro' ? 'critico' : 'aviso'} titulo={a.titulo}>
          {a.texto}
        </Faixa>
      ))}
      <AsFaixas faixas={conhecido.faixas} />
      {doPresidente && <OAltoDoPresidente d={doPresidente} aoAjustes={aoAjustes} aoDecidir={decidir} aoVerSemNota={verSemNota} />}
      {doPresidente && !primeiraVez && <OQueOEscritorioMandou vez={vez} aoConferir={aoConferir} />}
      {doPresidente && primeiraVez && <PrimeiraVez sugestao={doPresidente.primeiraVez?.sugestao ?? null} aoFeito={recarregar} />}
      {!primeiraVez &&
        (estado.tipo === 'erro' ? (
          <div className="space-y-3">
            <FiltrosDasPartes d={conhecido} {...filtragem} />
            <NaoMontou msg={estado.msg} tentar={recarregar} />
          </div>
        ) : (
          <div className={cn(lendo && 'opacity-70')} aria-busy={lendo}>
            <ListaDasPartes d={conhecido} aoAbrir={(p) => setGaveta({ qual: 'parte', id: p.id, nome: p.nome })} {...filtragem} />
          </div>
        ))}
      {doPresidente && !primeiraVez && <OQueFazer d={doPresidente} aoDecidir={decidir} aoVer={() => setGaveta({ qual: 'comoVe' })} />}
      {conhecido.quem === 'gerente' && !primeiraVez && <p className={`break-words text-sm ${texto2}`}>Você vê o que falta da sua loja. Os valores e o envio são do presidente.</p>}

      {gaveta?.qual === 'parte' && (
        <GavetaDaParte
          key={gaveta.id}
          mes={conhecido.mes}
          parte={gaveta}
          vez={vez}
          aoFechar={() => setGaveta(null)}
          aoMandarCorrecao={doPresidente?.correcao ? () => decidir({ qual: 'corrigir' }) : undefined}
          aoVerSemNota={doPresidente ? verSemNota : undefined}
        />
      )}
      {gaveta?.qual === 'semNota' && <GavetaSemNota mes={conhecido.mes} vez={vez} aoFechar={() => setGaveta(null)} />}
      {gaveta?.qual === 'comoVe' && doPresidente && (
        <GavetaComoOContadorVe mes={conhecido.mes} pessoas={doPresidente.mandado?.pessoas ?? doPresidente.envio?.pessoas ?? []} vez={vez} aoFechar={() => setGaveta(null)} />
      )}
      {decisao && doPresidente && <ADecisao d={doPresidente} decisao={decisao} volta={volta} />}
    </div>
  );
}
