'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiAdmissao, type GavetaDaAdmissao as Dados, type ItemDaAdmissao, type ResultadoDoLink } from '@/lib/api-admissao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ContratoDaAdmissao } from '@/components/contrato/contrato-da-admissao';
import { EsocialDaAdmissao } from '@/components/esocial/esocial-da-admissao';
import { ConferirDocumento } from './conferir-documento';
import { EncerrarAdmissao } from './encerrar-admissao';
import { GavetaDoAso } from './gaveta-do-aso';
import {
  COR_DO_ESTADO,
  dataHoraLonga,
  dataLonga,
  motivoDoEnvio,
  NOME_DO_ESTADO,
  primeiroNome,
  quandoDoEvento,
  reaisDe,
  SIMBOLO_DO_ESTADO,
  VINCULO_ROTULO,
} from './textos';

// A GAVETA DA ADMISSÃO (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Admissão", linhas 2422–2614): a
// situação, os dados, as faixas do menor de 18 e dos bloqueios, "O que falta para trabalhar" com os itens EXATAMENTE como a
// rota manda (a tela não calcula — V74) e a ação de cada um, o histórico e o "Encerrar a admissão". O contrato e o eSocial
// são das telas deles (montadas aqui). Toda ação dá retorno e relê a gaveta; só a leitura mais nova vale (V64).

const MOTIVO_ROTULO: Record<string, string> = {
  desistiu: 'desistiu da vaga',
  sem_dados: 'não mandou os dados',
  aso_inapto: 'exame (ASO) inapto',
  outro: 'outro motivo',
};

/** O texto do servidor pede um link novo ("peça fotos novas com um link novo"): a tela oferece o botão. */
const pedeLinkNovo = (i: ItemDaAdmissao) => i.estado !== 'feito' && /link novo/i.test(i.detalhe);

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] sm:gap-3">
      <dt className={texto2}>{rotulo}</dt>
      <dd className="m-0 min-w-0 break-words font-semibold">{children}</dd>
    </div>
  );
}

function Faixa({ tom, titulo, children }: { tom: 'aviso' | 'critico' | 'ok'; titulo: string; children: React.ReactNode }) {
  const cor = tom === 'critico' ? 'border-destructive bg-destructive/10' : tom === 'ok' ? 'border-ok bg-ok/10' : 'border-warn bg-warn/10';
  return (
    <div className={`rounded-md border-l-4 px-3 py-2 text-sm ${cor}`} role="status">
      <b className="block">{titulo}</b>
      {children}
    </div>
  );
}

export function GavetaDaAdmissao({ id, aoFechar, aoMudar, aoEncerrada }: { id: string; aoFechar: () => void; aoMudar: () => void; aoEncerrada: () => void }) {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState<{ texto: string; aviso: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [envio, setEnvio] = useState<ResultadoDoLink | null>(null);
  const [conferindoDoc, setConferindoDoc] = useState(false);
  const [aso, setAso] = useState(false);
  const [encerrando, setEncerrando] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    void ler(
      () => apiAdmissao.ler(id),
      (dados) => {
        setD(dados);
        setErro(null);
      },
      (e) => {
        // A falta de acesso e a admissão que não é desta loja não são falha de leitura: a tela diz o porquê (V37).
        const aviso = e instanceof ApiError && (e.status === 403 || e.status === 404);
        setErro({ texto: aviso && e instanceof Error ? e.message : 'Não deu para abrir a admissão. Confira a internet e tente de novo.', aviso });
      },
    );
  }, [id, ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const mudou = () => {
    carregar();
    aoMudar();
  };

  const fazer = async (acao: () => Promise<unknown>, ok: string) => {
    setOcupado(true);
    try {
      await acao();
      toast.success(ok);
      mudou();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu certo. Tente de novo.');
    } finally {
      setOcupado(false);
    }
  };

  const titulo = d ? `${d.nome} · admissão` : 'Admissão';

  if (!d)
    return (
      <Gaveta titulo={titulo} aoFechar={aoFechar} voltarPara="admissoes-titulo">
        {erro ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 basis-60">{erro.texto}</span>
            {!erro.aviso && (
              <Button type="button" variant="outline" size="sm" onClick={carregar}>
                Tentar de novo
              </Button>
            )}
          </div>
        ) : (
          <p className={texto2}>Carregando a admissão…</p>
        )}
      </Gaveta>
    );

  const quem = primeiroNome(d.nome);
  const conta = d.conta;
  const encerrada = d.situacao === 'encerrada' || !!d.encerrada;
  const temFrente = d.documentos.some((x) => x.tipo === 'doc_frente');
  const itemDados = conta.itens.find((i) => i.codigo === 'dados');

  async function mandarLink() {
    setOcupado(true);
    try {
      const res = await apiAdmissao.linkNovo(d!.id);
      // `resultado` nulo: outro pedido de link novo (o outro toque, outra aba) chegou junto e trocou o link — esta chamada não
      // mandou nada; vale o link mais novo, e o envio dele fica no histórico.
      setEnvio(res.resultado === null ? null : res);
      if (res.resultado === 'enviado') toast.success(`Link novo mandado ao WhatsApp de ${quem}. Vale até ${dataLonga(res.venceEm)}.`);
      else if (res.resultado === null) toast.info(`Outro pedido de link novo para ${quem} chegou junto: vale o mais novo. Veja no histórico se ele saiu.`);
      else toast.info(motivoDoEnvio(res.resultado, quem));
      mudou();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para mandar o link. Tente de novo.');
    } finally {
      setOcupado(false);
    }
  }

  // A frase do rodapé (protótipo 2521–2523).
  const frase = encerrada
    ? 'Admissão encerrada.'
    : d.situacao === 'pronta'
      ? `Pronta para trabalhar desde ${dataLonga(d.prontaEm)}.`
      : conta.linkVencido
        ? 'Sem os dados, a admissão parou.'
        : itemDados && itemDados.estado !== 'feito'
          ? d.link.abertoEm
            ? `Esperando ${quem} mandar os dados.`
            : `Esperando ${quem} abrir o link.`
          : conta.faltam === 1
            ? 'Falta 1 item para o 1º turno.'
            : `Faltam ${conta.faltam} itens para o 1º turno.`;

  function acoesDoItem(i: ItemDaAdmissao) {
    if (encerrada) return null;
    switch (i.codigo) {
      case 'dados':
        if (i.estado === 'feito') return null;
        return (
          <div className="space-y-2">
            <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void mandarLink()}>
              {conta.linkVencido ? 'Mandar um link novo' : 'Mandar o link de novo'}
            </Button>
            {envio && envio.resultado !== 'enviado' && (
              <div className="space-y-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
                <p className="m-0">{motivoDoEnvio(envio.resultado, quem)}</p>
                {envio.waMe && (
                  <Button type="button" variant="outline" size="sm" onClick={() => window.open(envio.waMe as string, '_blank', 'noopener,noreferrer')}>
                    Mandar pelo meu WhatsApp
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      case 'documento':
        return (
          <div className="flex flex-wrap gap-2">
            {i.estado === 'falta' && temFrente && (
              <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => setConferindoDoc(true)}>
                Conferir o documento
              </Button>
            )}
            {pedeLinkNovo(i) && (
              <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void mandarLink()}>
                Mandar um link novo
              </Button>
            )}
          </div>
        );
      case 'pix':
        if (i.estado !== 'falta') return null;
        return (
          <div className="space-y-2">
            {d!.pixMascarado && (
              <p className="m-0">
                Informada: <b className="font-mono">{d!.pixMascarado}</b>
                {d!.cpfMascarado ? (
                  <>
                    {' '}
                    · CPF de {quem}: <b className="font-mono">{d!.cpfMascarado}</b>
                  </>
                ) : null}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {d!.pixMascarado && !pedeLinkNovo(i) && (
                <>
                  <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void fazer(() => apiAdmissao.conferirPix(d!.id, 'ok'), 'Chave Pix conferida.')}>
                    Conferi: é de {quem}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={ocupado}
                    onClick={() => void fazer(() => apiAdmissao.conferirPix(d!.id, 'recusado'), 'Anotado: a chave não é da pessoa. Peça outra com um link novo.')}
                  >
                    Não é de {quem}
                  </Button>
                </>
              )}
              {pedeLinkNovo(i) && (
                <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void mandarLink()}>
                  Mandar um link novo
                </Button>
              )}
            </div>
          </div>
        );
      case 'aso':
        if (i.estado === 'feito') return null;
        return (
          <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => setAso(true)}>
            Registrar o resultado
          </Button>
        );
      case 'contrato':
        return <ContratoDaAdmissao admissaoId={d!.id} aoMudar={mudou} />;
      case 'esocial':
        return <EsocialDaAdmissao admissaoId={d!.id} aoMudar={mudou} />;
      default:
        return null;
    }
  }

  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      voltarPara="admissoes-titulo"
      media
      rodape={
        <>
          <p className={`m-0 mr-auto min-w-0 flex-1 basis-48 self-center text-sm ${texto2}`} role="status">
            {frase}
          </p>
          {!encerrada && (
            <Button type="button" variant="outline" disabled={ocupado} onClick={() => setEncerrando(true)}>
              Encerrar a admissão
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <div className="flex flex-wrap gap-1.5">
          {encerrada ? (
            <Selo tom="neutro">Encerrada</Selo>
          ) : d.situacao === 'pronta' ? (
            <Selo tom="ok">Pronta para trabalhar</Selo>
          ) : conta.linkVencido ? (
            <Selo tom="critico">Link vencido</Selo>
          ) : (
            <Selo tom="aviso">Faltam {conta.faltam}</Selo>
          )}
          {d.menor18 && <Selo tom="aviso">Menor de 18</Selo>}
        </div>

        {d.encerrada && (
          <Faixa tom="aviso" titulo={`Admissão encerrada em ${dataLonga(d.encerrada.em)}`}>
            Motivo: {MOTIVO_ROTULO[d.encerrada.motivo] ?? d.encerrada.motivo}
            {d.encerrada.detalhe ? ` — ${d.encerrada.detalhe}` : ''}.
          </Faixa>
        )}

        {conta.bloqueio === 'idade' && (
          <Faixa tom="critico" titulo="A vaga pede 18 anos ou mais">
            Pela data de nascimento que veio no link, {quem} tem menos de 18 anos, e vaga noturna ou com bebida exige 18 anos (CI-17). A admissão não pode seguir nesta
            vaga.
          </Faixa>
        )}
        {d.menor18 && conta.bloqueio !== 'idade' && (
          <Faixa tom="aviso" titulo="Menor de 18">
            Pela data de nascimento que veio no link, {quem} tem menos de 18 anos. A loja recebe só a marca &quot;Menor de 18&quot;, sem a data. A Escala não deixa pôr {quem} em
            turno que passa das 22h, e vaga noturna ou com bebida exige 18 anos (CI-17).{' '}
            <Link href="/escala" className="font-semibold underline underline-offset-2">
              Ver a marca na Escala
            </Link>
          </Faixa>
        )}
        {conta.bloqueio === 'aso_inapto' && (
          <Faixa tom="critico" titulo={'ASO "inapto" registrado'}>
            {quem} não pode começar nesta função, e o Regem trava as convocações. Converse com {quem} e com a contabilidade antes de encerrar a admissão. Ninguém vê o motivo
            médico: o Regem guarda só &quot;inapto&quot;, a data e a cópia do ASO.
          </Faixa>
        )}
        {d.situacao === 'pronta' && !encerrada && (
          <Faixa tom="ok" titulo={`Pronta desde ${dataLonga(d.prontaEm)}`}>
            A lista do que falta está completa: {quem} já pode ir para a Escala.
          </Faixa>
        )}

        <dl className="m-0 space-y-2">
          <Dado rotulo="Vínculo">{VINCULO_ROTULO[d.vinculo]}</Dado>
          <Dado rotulo="Função">{d.funcao || '—'}</Dado>
          {d.vinculo === 'intermitente' ? (
            <Dado rotulo="Hora de dia · de noite">
              <span className="font-mono">
                {reaisDe(d.horaDiaCentavos)} · {reaisDe(d.horaNoiteCentavos)}
              </span>
            </Dado>
          ) : (
            <Dado rotulo="Salário do mês">
              <span className="font-mono">{reaisDe(d.salarioMesCentavos)}</span>
            </Dado>
          )}
          <Dado rotulo="CPF">{d.cpfMascarado ? <span className="font-mono">{d.cpfMascarado}</span> : <span className={`font-normal ${texto2}`}>chega pelo link</span>}</Dado>
          <Dado rotulo="Contratada">
            {dataHoraLonga(d.contratadaEm)}
            {d.contratadaPorNome ? `, por ${d.contratadaPorNome}` : ''}
          </Dado>
        </dl>

        <section className="space-y-2" aria-labelledby="admissao-falta-titulo">
          <h3 id="admissao-falta-titulo" className="m-0 font-display text-base font-bold">
            O que falta para trabalhar
          </h3>
          <p className={`m-0 ${texto2}`}>O 1º turno só sai com o contrato assinado, o exame (ASO) &quot;apto&quot; e o recibo do eSocial.</p>
          <ul className="m-0 list-none space-y-2 p-0">
            {conta.itens.map((i) => {
              const acoes = acoesDoItem(i);
              return (
                <li key={i.codigo} className="flex gap-3 rounded-lg border border-border p-3">
                  <span aria-hidden="true" className={`grid h-7 w-7 flex-none place-items-center rounded-full font-mono text-sm font-bold ${COR_DO_ESTADO[i.estado]}`}>
                    {SIMBOLO_DO_ESTADO[i.estado]}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="m-0">
                      <span className="sr-only">{NOME_DO_ESTADO[i.estado]}: </span>
                      <b className="block">{i.titulo}</b>
                      <span className={texto2}>{i.detalhe}</span>
                    </p>
                    {acoes}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className={`m-0 text-xs ${texto2}`}>✓ feito … falta ! trava o 1º turno · espera outro passo</p>
          {d.termoImagemPedido === true && (
            <p className={`m-0 ${texto2}`}>
              Fora da lista, porque não trava nada: o termo de imagem e voz. {quem} pediu o termo no link; ele vai à parte, e recusar não muda nada (CI-19).
            </p>
          )}
          {d.termoImagemPedido === false && (
            <p className={`m-0 ${texto2}`}>Fora da lista: {quem} não quis assinar o termo de imagem e voz. Nada travou, e nenhuma foto vai ao marketing (CI-19).</p>
          )}
        </section>

        <section className="space-y-2" aria-labelledby="admissao-historico-titulo">
          <h3 id="admissao-historico-titulo" className="m-0 font-display text-base font-bold">
            Histórico
          </h3>
          {d.eventos.length === 0 ? (
            <p className={`m-0 ${texto2}`}>Nada registrado ainda.</p>
          ) : (
            <ul className="m-0 list-none space-y-1.5 border-l-2 border-border p-0 pl-3">
              {d.eventos.map((ev, n) => (
                <li key={`${ev.em}-${n}`}>
                  <time className={`mr-2 font-mono text-xs ${texto2}`} dateTime={ev.em}>
                    {quandoDoEvento(ev.em)}
                  </time>
                  {ev.texto}
                </li>
              ))}
            </ul>
          )}
          <p className={`m-0 text-xs ${texto2}`}>Cada mudança vai à auditoria, sem os dígitos do CPF. Só o presidente e o gerente veem esta gaveta.</p>
        </section>
      </div>

      {conferindoDoc && (
        <ConferirDocumento
          admissaoId={d.id}
          nome={d.nome}
          documentos={d.documentos}
          aoFechar={() => setConferindoDoc(false)}
          aoConferido={() => {
            setConferindoDoc(false);
            mudou();
          }}
        />
      )}
      {aso && <GavetaDoAso admissaoId={d.id} nome={d.nome} aoFechar={() => setAso(false)} aoRegistrado={mudou} />}
      {encerrando && (
        <EncerrarAdmissao
          admissaoId={d.id}
          nome={d.nome}
          aoFechar={() => setEncerrando(false)}
          aoEncerrada={() => {
            setEncerrando(false);
            aoEncerrada();
          }}
        />
      )}
    </Gaveta>
  );
}
