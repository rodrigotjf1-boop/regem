'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { distApi } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { Bloco, LinkDeFora, NEUTRO, PRIMARIO, mensagemDe, quando } from '../vigia-codigo/comum';
import { type RegraAberta, SeloDaRegra, dataBr, folgaNaGaveta, oQueMudaParaAsLojas, quemEspera } from './comum';

// A gaveta de uma regra (protótipo: "A regra" e "O que muda para as lojas"), com o que já mudou nela. "Conferi a norma hoje" e
// "Desligar" pedem confirmação em diálogo — valem para todas as lojas do lugar. As duas levam a `versao` que a gaveta mostrou:
// se outra pessoa mudou no meio, o servidor recusa (409) e a gaveta relê.

type Pergunta = 'conferir' | 'desligar' | 'ligar';

export function GavetaDaRegra({
  id,
  papel,
  aviso,
  aoFechar,
  aoMudar,
  aoEditar,
}: {
  id: string;
  papel: string;
  /** O que acabou de acontecer ("Regra criada…"), quando a gaveta abre depois de gravar. */
  aviso?: string;
  aoFechar: () => void;
  aoMudar: () => void;
  aoEditar: (r: RegraAberta) => void;
}) {
  const [r, setR] = useState<RegraAberta | null>(null);
  const [erroLeitura, setErroLeitura] = useState('');
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState(aviso ?? '');
  const ler = useRef(soAMaisNova()).current;

  const abrir = useCallback(
    () =>
      ler(
        () => distApi.regraPorCidade(id) as Promise<RegraAberta>,
        (v) => {
          setR(v);
          setErroLeitura('');
        },
        (e) => setErroLeitura(mensagemDe(e, 'Não consegui abrir a regra.')),
      ),
    [id, ler],
  );

  useEffect(() => {
    void abrir();
  }, [abrir]);

  async function confirmar() {
    if (!r || !pergunta) return;
    const qual = pergunta;
    setOcupado(true);
    setErro('');
    setFeito('');
    ler.invalidar();
    try {
      const nova = (qual === 'conferir' ? await distApi.conferirRegra(r.id, r.versao) : await distApi.mudarRegra(r.id, { versao: r.versao, ativa: qual === 'ligar' })) as RegraAberta;
      setR(nova);
      setFeito(
        qual === 'conferir'
          ? r.doDia
            ? 'Lida hoje, e vale só hoje. As lojas que esperavam já podem mandar a mensagem à operadora.'
            : 'Conferida hoje. A próxima conferência é em 180 dias.'
          : qual === 'ligar'
            ? 'Regra ligada.'
            : 'Regra desligada. As lojas deste lugar deixaram de usá-la.',
      );
      aoMudar();
    } catch (e) {
      setErro(mensagemDe(e, 'Não consegui gravar.'));
      // Mudou no meio (409) ou outra recusa: relê para a gaveta mostrar como está agora.
      aoMudar();
      await abrir();
    } finally {
      setPergunta(null);
      setOcupado(false);
    }
  }

  const rodape = r && (
    <>
      <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => setPergunta(r.ativa ? 'desligar' : 'ligar')}>
        {r.ativa ? 'Desligar' : 'Ligar'}
      </button>
      <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => aoEditar(r)}>
        Editar
      </button>
      {r.ativa && (
        <button type="button" className={PRIMARIO} disabled={ocupado} onClick={() => setPergunta('conferir')}>
          {r?.contato ? 'Conferi o telefone hoje' : 'Conferi a norma hoje'}
        </button>
      )}
    </>
  );

  return (
    <Gaveta titulo={r?.papel ?? papel} aoFechar={aoFechar} rodape={rodape || undefined}>
      <div className="space-y-4 text-sm">
        {!r && !erroLeitura && <p className="text-slate-400">Abrindo a regra…</p>}
        {erroLeitura && (
          <div className="space-y-2" role="alert">
            <p className="text-red-300">
              {erroLeitura} {r ? 'O que está aqui é da leitura anterior.' : ''}
            </p>
            <button type="button" className={NEUTRO} onClick={() => void abrir()}>
              Tentar de novo
            </button>
          </div>
        )}
        {feito && (
          <p className="text-emerald-300" role="status">
            {feito}
          </p>
        )}
        {erro && (
          <p className="text-red-300" role="alert">
            {erro}
          </p>
        )}
        {r && (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <SeloDaRegra r={r} />
              <span className="text-slate-300">{r.onde}</span>
            </p>
            {quemEspera(r) && <p className="break-words font-semibold text-amber-100">{quemEspera(r)}.</p>}
            <Bloco titulo="A regra">
              <dl className="space-y-2">
                <Linha rotulo={r.contato ? 'Telefone' : 'Prazo'}>{r.prazo}</Linha>
                {!r.contato && !r.doDia && <Linha rotulo="Folga sugerida">{folgaNaGaveta(r)}</Linha>}
                <Linha rotulo={r.contato ? 'De onde saiu' : 'Norma'}>
                  {r.norma}
                  {r.normaUrl ? (
                    <span className="mt-0.5 block text-xs">
                      <LinkDeFora href={r.normaUrl}>Abrir no site oficial ↗</LinkDeFora>
                    </span>
                  ) : (
                    <span className="mt-0.5 block text-xs text-slate-400">Sem o endereço oficial.</span>
                  )}
                </Linha>
                <Linha rotulo="Conferida em">{r.conferidaEm ? `${dataBr(r.conferidaEm)}${r.conferidaPorNome ? `, por ${r.conferidaPorNome}` : ''}` : 'Nunca'}</Linha>
              </dl>
            </Bloco>
            {r.observacao && (
              <Bloco titulo="O que a loja lê junto">
                <p className="break-words text-slate-200">{r.observacao}</p>
              </Bloco>
            )}
            <Bloco titulo="O que muda para as lojas">
              <p className="text-slate-200">{oQueMudaParaAsLojas(r)}</p>
            </Bloco>
            <Bloco titulo="Histórico">
              {r.historico.length ? (
                <ul className="space-y-1 text-slate-200">
                  {r.historico.map((h, i) => (
                    <li key={`${h.em}-${i}`} className="break-words">
                      {h.frase}{' '}
                      <span className="text-xs text-slate-400">
                        {h.quem ? `${h.quem}, ` : ''}
                        {quando(h.em)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400">Veio na primeira carga; ninguém mudou ainda.</p>
              )}
            </Bloco>
          </>
        )}
      </div>
      {r && pergunta && (
        <Dialogo
          alerta
          largura="sm"
          fecharNoFundo={!ocupado}
          titulo={r.contato ? (pergunta === 'conferir' ? 'Conferir o telefone' : pergunta === 'ligar' ? 'Ligar o telefone' : 'Desligar o telefone') : pergunta === 'conferir' ? 'Conferir a norma' : pergunta === 'ligar' ? 'Ligar a regra' : 'Desligar a regra'}
          aoFechar={() => !ocupado && setPergunta(null)}
          rodape={
            <>
              <button type="button" className={NEUTRO} disabled={ocupado} onClick={() => setPergunta(null)} data-foco-inicial>
                Cancelar
              </button>
              <button type="button" className={PRIMARIO} disabled={ocupado} onClick={() => void confirmar()}>
                {ocupado ? 'Gravando…' : pergunta === 'conferir' ? 'Li e confere' : pergunta === 'ligar' ? 'Ligar' : 'Desligar'}
              </button>
            </>
          }
        >
          <div className="space-y-2 text-sm text-slate-200">
            <p className="break-words">
              <b>{r.papel}</b> · {r.onde} · {r.prazo}
            </p>
            {pergunta === 'conferir' && (
              <>
                <p>
                  {r.contato
                    ? 'Só confirme depois de abrir a página oficial e ler que o número é este. O seu nome e a data de hoje ficam guardados, e as lojas deste lugar passam a ver o telefone.'
                    : r.doDia
                      ? 'Só confirme depois de abrir a norma, ler que a taxa e o prazo são estes e ver que nenhuma decisão da Justiça os suspendeu. Se suspendeu, volte e toque em "Desligar". O seu nome e a data de hoje ficam na regra, e a leitura vale só hoje.'
                      : 'Só confirme depois de abrir a norma e ler que o prazo é este. O seu nome e a data de hoje ficam na regra, e as lojas deste lugar passam a ver o prazo como conferido.'}
                </p>
                {r.normaUrl && (
                  <p className="text-xs">
                    <LinkDeFora href={r.normaUrl}>Abrir no site oficial ↗</LinkDeFora>
                  </p>
                )}
              </>
            )}
            {pergunta === 'desligar' && (
              <p>
                {r.contato
                  ? 'As lojas deste lugar deixam de ver este telefone. Dá para ligar de novo por aqui.'
                  : r.doDia
                    ? 'As lojas param de comparar o vale com este limite, e nenhuma mensagem à operadora sai. O que já foi mandado não muda. Dá para ligar de novo por aqui.'
                    : 'As lojas deste lugar deixam de ver este prazo e esta norma. O que elas já guardaram não muda. Dá para ligar de novo por aqui.'}
              </p>
            )}
            {pergunta === 'ligar' && <p>Ela volta a valer para as lojas deste lugar, com a última conferência que teve.</p>}
          </div>
        </Dialogo>
      )}
    </Gaveta>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
      <dt className="text-xs text-slate-400 sm:pt-0.5">{rotulo}</dt>
      <dd className="min-w-0 break-words text-slate-100">{children}</dd>
    </div>
  );
}
