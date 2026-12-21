'use client';

import { useState } from 'react';
import type { EsocialDaAdmissaoResposta, EventoDoEsocial } from '@/lib/api-esocial';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { dataHoraLonga, quandoCurto } from '@/components/admissao/textos';
import { FaixaDoEsocial } from './faixa-do-esocial';
import { ReciboAMao } from './recibo-a-mao';
import { NOME_DO_EVENTO, aceitoDe, type EstadoDoRegistro } from './estado-do-registro';

// O CORPO DE CADA ESTADO do "Registro no eSocial" (protótipo, aba "eSocial", parte 3), com os textos do protótipo. As frases
// sem artigo antes do nome ("de Carla", não "da Carla"): o sexo da pessoa só chega pelo link (CI-14), como na gaveta.

type Props = {
  d: EsocialDaAdmissaoResposta;
  estado: EstadoDoRegistro;
  ocupado: boolean;
  aoConferir: (evento: EventoDoEsocial) => void;
  aoInformarDados: () => void;
  aoConsultar: () => void;
  aoLancarRecibo: (evento: EventoDoEsocial, recibo: string) => Promise<boolean>;
  aoBaixar: () => void;
};

const horaDe = (iso: string | null) => (iso ? quandoCurto(iso).replace(/^hoje, /, '') : '—');

export function RegistroNaTela(p: Props) {
  const { d, estado } = p;
  const nome = d.primeiroNome;
  const aceitos = (['S-2190', 'S-2200'] as const).filter((e) => !!aceitoDe(d.envios, e));

  switch (estado.tipo) {
    case 'encerrada':
      return <p className="m-0">A admissão foi encerrada: nada mais vai ao eSocial por aqui.</p>;

    case 'contabilidade':
      return (
        <div className="space-y-3">
          <p className="m-0">
            O envio pelo Regem está desligado: a contabilidade envia a admissão de {nome}. Quando ela mandar o recibo, lance o número aqui.
          </p>
          {/* A data de início também monta o contrato CLT (a experiência conta dela, versão 3 dos textos): o mesmo diálogo dos
              outros estados, enquanto nada foi aceito (depois, o servidor recusa com ESOCIAL_JA_ENVIADO). */}
          {!aceitos.length && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal py-2" disabled={p.ocupado} onClick={p.aoInformarDados}>
                {d.dataInicio ? 'Mudar a matrícula ou a data de início' : 'Informar a data de início'}
              </Button>
            </div>
          )}
          <ReciboAMao nome={nome} aceitos={aceitos} ocupado={p.ocupado} aoLancar={p.aoLancarRecibo} aoBaixar={p.aoBaixar} />
        </div>
      );

    case 'faltam':
      return (
        <div className="space-y-3">
          <ItensDoRegistro {...p} />
          {!aceitoDe(d.envios, 'S-2190') && (
            <p className={`m-0 ${texto2}`}>
              Com a matrícula, o registro preliminar já pode ir, e a admissão vai depois. Se ele sozinho libera a 1ª convocação fica a confirmar com a contabilidade.
            </p>
          )}
          {(estado.evento === 'S-2190' || (d.matricula && d.dataInicio)) && (
            <div className="flex flex-wrap gap-2">
              {/* Rótulo comprido: quebra a linha no estreito (em 320 px ele passava 12 px da janela, roteiro contratacao-admissoes). */}
              {estado.evento === 'S-2190' && (
                <Button type="button" size="sm" className="h-auto min-h-11 whitespace-normal py-2" disabled={p.ocupado} onClick={() => p.aoConferir('S-2190')}>
                  Conferir e enviar o registro preliminar
                </Button>
              )}
              {/* Com as duas já informadas, a lista não tem o botão: mudar a data de início (o contrato CLT conta a experiência
                  dela) fica aqui, como no "Pronto". */}
              {d.matricula && d.dataInicio && (
                <Button type="button" variant="ghost" size="sm" className="h-auto min-h-11 whitespace-normal py-2" disabled={p.ocupado} onClick={p.aoInformarDados}>
                  Mudar a matrícula ou a data de início
                </Button>
              )}
            </div>
          )}
        </div>
      );

    case 'pronto':
      return (
        <div className="space-y-3">
          <ResumoQueVai d={d} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={p.ocupado} onClick={() => p.aoConferir('S-2200')}>
              Conferir e enviar
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-auto min-h-11 whitespace-normal py-2" disabled={p.ocupado} onClick={p.aoInformarDados}>
              Mudar a matrícula ou a data de início
            </Button>
          </div>
        </div>
      );

    case 'enviando':
      return (
        <FaixaDoEsocial
          tom="info"
          titulo={estado.envio.enviadoEm ? `Enviado às ${horaDe(estado.envio.enviadoEm)} · esperando a resposta do eSocial` : 'Enviando ao eSocial…'}
        >
          <span className="block">Pode fechar a gaveta: a resposta aparece aqui. A 1ª convocação de {nome} continua travada até o recibo.</span>
          <span className={`block text-xs ${texto2}`}>Vai {NOME_DO_EVENTO[estado.envio.evento]}.</span>
        </FaixaDoEsocial>
      );

    case 'a_confirmar': {
      const e = estado.envio;
      return (
        <div className="space-y-2">
          <FaixaDoEsocial tom="aviso" titulo="A confirmar: o eSocial ainda não respondeu">
            <span className="block">O Regem não envia de novo sozinho. Ele consulta o resultado do envio e mostra aqui. A 1ª convocação continua travada.</span>
          </FaixaDoEsocial>
          <ul className={`m-0 list-none space-y-0.5 p-0 text-xs ${texto2}`}>
            {e.temProtocolo ? (
              <li>
                <span className="font-mono">{horaDe(e.enviadoEm)}</span> Enviado. O eSocial recebeu e deu o protocolo.
              </li>
            ) : (
              <li>
                <span className="font-mono">{horaDe(e.enviadoEm)}</span> Enviado, mas o eSocial não devolveu o protocolo. Se em 2 horas não houver resposta, a gaveta mostra o que fazer.
              </li>
            )}
            {e.consultas > 0 && (
              <li>
                <span className="font-mono">{horaDe(e.atualizadoEm)}</span> {e.consultas === 1 ? 'Consulta' : `${e.consultas} consultas`}: ainda sem resultado.
              </li>
            )}
          </ul>
          {e.temProtocolo && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={p.ocupado} onClick={p.aoConsultar}>
                Consultar agora
              </Button>
              <span className={`text-xs ${texto2}`}>Só quem envia vê o resultado do envio: por isso a consulta é do Regem.</span>
            </div>
          )}
        </div>
      );
    }

    case 'aceito': {
      const e = estado.envio;
      const pelaContabilidade = e.origem === 'contabilidade';
      return (
        <div className="space-y-2">
          <FaixaDoEsocial
            tom="ok"
            titulo={
              pelaContabilidade
                ? `Recibo lançado ${dataHoraLonga(e.conferidoEm)}${e.conferidoPorNome ? `, por ${e.conferidoPorNome}` : ''}. A admissão de ${nome} está registrada.`
                : `Aceito pelo eSocial ${dataHoraLonga(e.respondidoEm)}. A admissão de ${nome} está registrada.`
            }
          >
            <span className="block">
              Número do recibo <span className="font-mono font-semibold">{e.recibo}</span>
              {pelaContabilidade && ' · enviado pela contabilidade'}
            </span>
          </FaixaDoEsocial>
          <p className={`m-0 ${texto2}`}>
            A 1ª convocação de {nome} está liberada no que depende do eSocial. As outras conferências da convocação continuam (contrato, exame, piso, regras da Escala).
          </p>
        </div>
      );
    }

    case 'recusado':
      return <Recusado {...p} estado={estado} aceitos={aceitos} />;
  }
}

function Recusado(p: Props & { estado: Extract<EstadoDoRegistro, { tipo: 'recusado' }>; aceitos: EventoDoEsocial[] }) {
  const { d, estado } = p;
  const [recibo, setRecibo] = useState(false);
  const t = estado.envio.traducao;
  const ocs = estado.envio.ocorrencias ?? [];
  const oficiais = ocs.filter((o) => !String(o.codigo).startsWith('regem-'));
  return (
    <div className="space-y-3">
      <FaixaDoEsocial tom="critico" titulo={t?.titulo ?? 'O eSocial recusou o registro'}>
        <span className="block">{t?.texto ?? 'Nada foi registrado.'}</span>
        <span className={`block text-xs ${texto2}`}>
          Era {NOME_DO_EVENTO[estado.envio.evento]}
          {estado.envio.respondidoEm ? `, respondido ${dataHoraLonga(estado.envio.respondidoEm)}` : ''}.
        </span>
      </FaixaDoEsocial>
      {!!t?.oQueFazer.length && (
        <div>
          <b className="block">O que fazer</b>
          <ol className="m-0 list-decimal space-y-0.5 pl-5">
            {t.oQueFazer.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ol>
        </div>
      )}
      {oficiais.length > 0 && (
        <details className="rounded-md border border-border px-3 py-2">
          <summary className="cursor-pointer font-semibold">O que o eSocial mandou</summary>
          <ul className="m-0 mt-2 list-none space-y-1 p-0 text-xs">
            {oficiais.map((o, i) => (
              <li key={`${o.codigo}-${i}`} className="break-words">
                <span className="font-mono font-semibold">{o.codigo}</span> {o.descricao}
              </li>
            ))}
          </ul>
        </details>
      )}
      {estado.evento && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={p.ocupado} onClick={() => p.aoConferir(estado.evento!)}>
            Enviar de novo
          </Button>
          {!recibo && (
            <Button type="button" variant="ghost" size="sm" className="h-auto min-h-11 whitespace-normal py-2" disabled={p.ocupado} onClick={() => setRecibo(true)}>
              A contabilidade enviou? Lançar o recibo
            </Button>
          )}
        </div>
      )}
      {!estado.evento && d.envioLigado && <ItensDoRegistro {...p} />}
      {(recibo || !d.envioLigado) && (
        <ReciboAMao nome={d.primeiroNome} aceitos={p.aceitos} ocupado={p.ocupado} aoLancar={p.aoLancarRecibo} aoBaixar={p.aoBaixar} />
      )}
    </div>
  );
}

/** Os 4 itens do "Faltam dados" (de onde vem cada um), com o "Informar a matrícula" onde a loja resolve aqui. */
function ItensDoRegistro({ d, ocupado, aoInformarDados }: Props) {
  return (
    <ul className="m-0 list-none space-y-1.5 p-0">
      {d.itens.map((i) => {
        const pedeDados = i.codigo === 'matricula' || (i.codigo === 'contrato' && i.falta.some((f) => /data de início/.test(f)));
        return (
          <li key={i.codigo} className="flex gap-2">
            <span aria-hidden="true" className={`w-4 flex-none text-center font-bold ${i.pronto ? 'text-ok' : 'text-warn'}`}>
              {i.pronto ? '✓' : '!'}
            </span>
            <span className="min-w-0 flex-1">
              <span className="sr-only">{i.pronto ? 'Pronto: ' : 'Falta: '}</span>
              <b className="block">{i.titulo}</b>
              <span className={`block ${texto2}`}>{i.origem}</span>
              {!i.pronto && i.falta.length > 0 && <span className="block">Falta {i.falta.join(', ')}.</span>}
              {!i.pronto && pedeDados && (
                <Button type="button" variant="outline" size="sm" className="mt-1" disabled={ocupado} onClick={aoInformarDados}>
                  {i.codigo === 'matricula' ? 'Informar a matrícula' : 'Informar a data de início'}
                </Button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** "Vai a admissão (S-2200), com:" — o resumo que o servidor montou (o CPF só mascarado). */
function ResumoQueVai({ d }: { d: EsocialDaAdmissaoResposta }) {
  return (
    <div className="space-y-2">
      <b className="block">Vai a admissão (S-2200), com:</b>
      <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
        {d.resumo.map((r) => (
          <div key={r.rotulo} className="contents">
            <dt className={texto2}>{r.rotulo}</dt>
            <dd className={`m-0 min-w-0 break-words font-semibold ${r.rotulo === 'CPF' || r.rotulo === 'Matrícula' ? 'font-mono' : ''}`}>{r.valor ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <p className={`m-0 text-xs ${texto2}`}>Sai do link seguro, do contrato assinado e dos dados da contabilidade. Para mudar, corrija na origem.</p>
    </div>
  );
}
