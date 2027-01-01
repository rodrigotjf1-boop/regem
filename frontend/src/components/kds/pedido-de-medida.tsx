'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useAberto, useAnotar, useDecisao, useGrau, useHora, type ComidaDe } from '@/components/cozinha/ganchos';
import { deNovoAs } from '@/components/cozinha/hora';
import {
  TOM_DA_FAIXA,
  TOM_DO_QUE_ESFRIA,
  aoDigitar,
  aoGuardar,
  emFrase,
  foraDaFaixa,
  grau,
  lerGrau,
  limparGrau,
  noCampo,
  trocarOSinal,
  type Comida,
  type DestinoDaComida,
  type PainelDaMedida,
} from '@/lib/cozinha';
import { TECLAS, alvoDoPainel, apertar, nomeDoAviso, pessoaDaVez, porQueNaoMede, quemMostrar } from '@/lib/kds-medidas';
import type { AvisoComRef, MedidasDoKds, PortaDoKds } from './use-medidas-do-kds';

// O QUADRO DAS MEDIDAS NO KDS (fase S1 da "Segurança dos alimentos"): o "Anotar" e o "Abrir" do aviso no rodapé. O número entra pelo teclado
// grande da tela (ou pelo de verdade), e quem mediu toca no próprio nome: a tela da cozinha é de todos, e quem a abriu pode não ser quem
// está na frente da geladeira. Fora da faixa, o quadro mostra o que conferir e pergunta da comida. Quem decide é a pessoa (SA-6).
//
// Tocar fora não fecha: um esbarrão perderia o número. As classes `k-` são as da tela, nos dois temas.

type TomDoDito = 'critico' | 'aviso' | 'ok' | 'info';
type Pessoa = PainelDaMedida['equipe'][number];
/** A resposta à medida. `fim` = só ela, com o que vem depois; senão, ela fica enquanto o que conferir é lido. */
type Resposta = { titulo: string; texto: string; tom: TomDoDito; fim: boolean };

interface Comum<A extends AvisoComRef> {
  m: MedidasDoKds<A>;
  /** O que o quadro mostrava mudou no servidor: a página relê os avisos. */
  aoMudar: () => void;
  /** O aviso curto da tela. */
  avisar: (texto: string, erro?: boolean) => void;
}

export function PedidoDeMedida<A extends AvisoComRef>({ aberto, aoCiente, ...comum }: Comum<A> & { aberto: NonNullable<MedidasDoKds<A>['aberto']>; aoCiente: (a: A) => void }) {
  const { m, avisar } = comum;
  const { aviso, ref, painel, erro } = aberto;
  const nome = emFrase(nomeDoAviso(aviso.titulo));
  const [fase, setFase] = useState<'medir' | 'ver'>(ref.espera === 'medir' ? 'medir' : 'ver');
  const [resposta, setResposta] = useState<Resposta | null>(null);

  const [abertoEm] = useState(() => Date.now());
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const equipe = painel?.equipe ?? [];
  const quem = equipe.find((p) => p.id === (escolhida ?? pessoaDaVez(equipe, m.ultima, abertoEm))) ?? null;

  /** Terminou. O quadro só fica se houver outro equipamento esperando, ou algo que a pessoa precise ler com calma. */
  function concluir(titulo: string, texto: string, tom: TomDoDito) {
    if (m.proximo || tom === 'critico') return setResposta({ titulo, texto, tom, fim: true });
    avisar(texto);
    m.fechar();
  }
  const ciente =
    ref.espera !== 'medir' && !m.saiu ? (
      <button
        type="button"
        className="k-bt"
        onClick={() => {
          m.fechar();
          aoCiente(aviso);
        }}
      >
        Ciente
      </button>
    ) : null;
  const fechar = (
    <button type="button" className="k-bt" onClick={m.fechar}>
      Fechar
    </button>
  );

  if (resposta?.fim)
    return (
      <Quadro
        titulo={`${resposta.titulo}: ${nome}`}
        pe={
          <>
            {fechar}
            {m.proximo && (
              <button type="button" className="k-bt pri" onClick={() => m.proximo && m.abrir(m.proximo)}>
                Medir o próximo: {emFrase(nomeDoAviso(m.proximo.titulo))}
              </button>
            )}
          </>
        }
      >
        <div className="k-dcorpo" role="status">
          <Dito tom={resposta.tom}>{resposta.texto}</Dito>
        </div>
      </Quadro>
    );

  const titulo = fase === 'medir' ? `Anotar: ${nome}` : resposta ? `${resposta.titulo}: ${nome}` : aviso.titulo;
  const naoMede = painel && porQueNaoMede(painel);
  if (!painel || (fase === 'medir' && naoMede))
    return (
      <Quadro
        titulo={titulo}
        pe={
          <>
            {fechar}
            {ciente}
          </>
        }
      >
        <div className="k-dcorpo">
          {resposta && <Dito tom={resposta.tom}>{resposta.texto}</Dito>}
          {naoMede ? (
            <Dito tom="info">{naoMede}</Dito>
          ) : erro ? (
            <NaoLi motivo={erro} tentar={() => m.reler()} />
          ) : (
            <p role="status">Um instante…</p>
          )}
        </div>
      </Quadro>
    );

  const gente = { equipe, eu: painel.eu, quem, aoEscolher: setEscolhida };
  if (fase === 'medir')
    return (
      <Medir
        {...comum}
        painel={painel}
        titulo={titulo}
        gente={gente}
        aoConcluir={concluir}
        aoSairDaFaixa={(texto) => {
          setResposta({ titulo: 'Anotado', texto, tom: 'critico', fim: false });
          setFase('ver');
          m.reler(true); // O que está no quadro é de antes da medida.
        }}
      />
    );
  return (
    <Ver
      {...comum}
      painel={painel}
      titulo={titulo}
      erro={erro}
      gente={gente}
      aoConcluir={concluir}
      pe={
        <>
          {fechar}
          {ciente}
          {!naoMede && (
            <button
              type="button"
              className="k-bt pri"
              onClick={() => {
                setResposta(null);
                setFase('medir');
              }}
            >
              Medir agora
            </button>
          )}
        </>
      }
    />
  );
}

// ───────────────────────────────────────────── medir ─────────────────────────────────────────────

interface Gente {
  equipe: readonly Pessoa[];
  eu: string | null;
  quem: Pessoa | null;
  aoEscolher: (id: string) => void;
}
type AoConcluir = (titulo: string, texto: string, tom: TomDoDito) => void;

function Medir<A extends AvisoComRef>({
  m,
  aoMudar,
  avisar,
  painel,
  titulo,
  gente,
  aoConcluir,
  aoSairDaFaixa,
}: Comum<A> & { painel: PainelDaMedida; titulo: string; gente: Gente; aoConcluir: AoConcluir; aoSairDaFaixa: (texto: string) => void }) {
  const alvo = alvoDoPainel(painel);
  const { loja, deNovoMinutos } = painel;
  const { quem } = gente;
  const id = useId();
  const hora = useHora(loja.fuso);
  const campo = useGrau(alvo.tipo);
  const envio = useAnotar(campo);
  const [erro, setErro] = useState('');
  const naTela = useAberto();
  const entrada = useRef<HTMLInputElement>(null);
  const focar = () => entrada.current?.focus({ preventScroll: true });
  useEffect(() => {
    const t = setTimeout(focar, 0);
    return () => clearTimeout(t);
  }, []);

  // Alguém respondeu a este pedido enquanto o quadro estava aberto: a última medida é lida de novo, e a pessoa vê antes de anotar outra.
  const [jaTinhaSaido] = useState(m.saiu);
  const anotei = useRef(false);
  const saiuAgora = m.saiu && !jaTinhaSaido;
  const { reler } = m;
  useEffect(() => {
    if (saiuAgora && !anotei.current) reler();
  }, [saiuAgora, reler]);

  const { texto, pergunta, impossivel, valor } = campo;
  const escrito = lerGrau(texto);
  const escrever = (novo: string) => {
    setErro('');
    campo.setTexto(novo);
    focar();
  };
  const aviso = valor !== null && alvo.tipo && alvo.limite ? aoDigitar({ tipo: alvo.tipo, limite: alvo.limite }, valor, deNovoAs(deNovoMinutos, loja.fuso)) : null;

  async function anotar() {
    if (valor === null || envio.enviando) return;
    if (!quem) return setErro('Falta dizer quem mediu.');
    setErro('');
    const r = await envio.anotar({
      alvo: alvo.alvo,
      alvoId: alvo.id,
      lido: null,
      fotoRef: null,
      porta: m.porta(),
      loja,
      quem: { id: quem.id, nome: quem.nome },
      nome: alvo.nome,
    });
    if (!r) return;
    if ('motivo' in r) {
      if (r.releia) aoMudar();
      if (naTela.current && !r.releia) return setErro(r.motivo);
      avisar(r.motivo, true);
      if (naTela.current) m.fechar();
      return;
    }
    anotei.current = true;
    m.disseQuemE(quem.id);
    if (!r.guardada) m.respondeu(alvo);
    const fora = alvo.alvo === 'aparelho' && (r.guardada ? !!alvo.tipo && !!alvo.limite && foraDaFaixa(alvo.tipo, alvo.limite, valor) : r.resposta.fora);
    const dito = r.guardada ? aoGuardar(fora ? deNovoAs(deNovoMinutos, loja.fuso) : null) : r.resposta.texto;
    // Quem fechou o quadro antes da resposta já está noutra coisa: nada se abre na frente dele.
    if (!naTela.current) return avisar(dito);
    if (fora && !r.guardada) return aoSairDaFaixa(dito);
    aoConcluir(r.guardada ? 'Guardado' : 'Anotado', dito, fora ? 'critico' : r.guardada || alvo.alvo === 'esfriamento' ? 'info' : 'ok');
  }

  return (
    <Quadro
      titulo={titulo}
      largo
      aoEnviar={() => void anotar()}
      pe={
        <>
          <button type="button" className="k-bt" onClick={m.fechar}>
            Voltar
          </button>
          <button type="submit" className="k-bt pri" disabled={valor === null || envio.enviando}>
            {envio.enviando ? 'Anotando…' : 'Anotar'}
          </button>
        </>
      }
    >
      <div className="k-mede">
        <div className="k-mede-dados">
          <dl className="k-pares">
            {alvo.linhas.map((l) => (
              <Par key={l.nome} nome={l.nome}>
                {l.valor}
              </Par>
            ))}
            {painel.alvo === 'aparelho' && <Par nome="Última medida">{painel.equipamento.grau ? `${painel.equipamento.grau}. ${painel.equipamento.quem}` : painel.equipamento.quem}</Par>}
            <Par nome="Hora">{hora}</Par>
          </dl>
          {saiuAgora && (
            <p className="k-nota" role="status">
              <b>Este pedido já saiu da tela.</b> Veja a última medida antes de anotar outra.
            </p>
          )}
        </div>
        <div className="k-mede-visor">
          <label htmlFor={id}>{alvo.pergunta}</label>
          <div className="k-visor">
            <input
              ref={entrada}
              id={id}
              inputMode="none"
              enterKeyHint="done"
              autoComplete="off"
              value={texto}
              aria-describedby={`${id}-dito`}
              onChange={(e) => escrever(limparGrau(e.target.value))}
              onKeyDown={(e) => {
                // No teclado de verdade, o sinal pode vir depois do número.
                if (e.key !== '-' && e.key !== '+') return;
                e.preventDefault();
                escrever(e.key === '-' ? trocarOSinal(texto) : texto.replace(/^-/, ''));
              }}
            />
            <span aria-hidden="true">°C</span>
            <button type="button" tabIndex={-1} aria-label="Apagar o último número" disabled={!texto} onMouseDown={segurarOFoco} onClick={() => escrever(texto.slice(0, -1))}>
              ⌫
            </button>
          </div>
          {/* Quem usa o teclado de verdade digita direto: as teclas da tela não entram no caminho do Tab. */}
          <div className="k-teclas" role="group" aria-label="Teclado de números">
            {TECLAS.map(({ tecla, rotulo, dito }) => (
              <button key={tecla} type="button" tabIndex={-1} aria-label={dito} onMouseDown={segurarOFoco} onClick={() => escrever(apertar(texto, tecla))}>
                {rotulo}
              </button>
            ))}
          </div>
        </div>
        <div className="k-mede-dito" id={`${id}-dito`} role="status">
          {erro ? (
            <Dito tom="critico">{erro}</Dito>
          ) : pergunta ? (
            <Dito tom="aviso">
              {pergunta.message}
              <span className="k-acoes">
                {pergunta.code === 'GRAU_SEM_SINAL' && escrito !== null && (
                  <button type="button" className="k-bt pri" onMouseDown={segurarOFoco} onClick={() => escrever(noCampo(-escrito))}>
                    É {grau(-escrito)}
                  </button>
                )}
                <button
                  type="button"
                  className="k-bt"
                  onMouseDown={segurarOFoco}
                  onClick={() => {
                    campo.confirmar();
                    focar();
                  }}
                >
                  {escrito === null ? 'É isso mesmo' : `É ${grau(escrito)} mesmo`}
                </button>
              </span>
            </Dito>
          ) : impossivel ? (
            <Dito tom="aviso">{impossivel}</Dito>
          ) : aviso ? (
            <Dito tom={aviso.tom} titulo={aviso.titulo}>
              {aviso.texto}
            </Dito>
          ) : (
            <p className="k-nota">
              Exemplo: {alvo.exemplo}. {alvo.dica}
            </p>
          )}
        </div>
        <div className="k-mede-quem">
          <QuemFoi
            rotulo="Quem mediu"
            gente={gente}
            aoEscolher={() => {
              setErro('');
              focar(); // O Enter do teclado de verdade anota.
            }}
          />
        </div>
      </div>
    </Quadro>
  );
}

/** O toque numa tecla da tela não tira o foco do campo. */
const segurarOFoco = (e: React.MouseEvent) => e.preventDefault();

function Par({ nome, children }: { nome: string; children: ReactNode }) {
  return (
    <div>
      <dt>{nome}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Quem está no turno, em botões; o resto da equipe, na lista. */
function QuemFoi({ rotulo, gente, aoEscolher }: { rotulo: string; gente: Gente; aoEscolher?: () => void }) {
  const id = useId();
  const { equipe, eu, quem } = gente;
  const { botoes, lista } = quemMostrar(equipe, eu);
  const escolher = (qual: string) => {
    gente.aoEscolher(qual);
    aoEscolher?.();
  };
  if (!equipe.length) return <p className="k-nota">{'Ninguém da equipe desta loja apareceu aqui. Anote no app, em Checklist & registros › Cozinha.'}</p>;
  return (
    <div className="k-quem">
      <b id={id}>{rotulo}</b>
      {botoes.length > 0 && (
        <div className="k-seg2" role="group" aria-labelledby={id}>
          {botoes.map((p) => (
            <button key={p.id} type="button" aria-pressed={p.id === quem?.id} onClick={() => escolher(p.id)}>
              {p.nome}
            </button>
          ))}
        </div>
      )}
      {lista.length > 0 && (
        <select className="k-sel" aria-label={botoes.length ? `${rotulo}: outra pessoa` : rotulo} value={lista.some((p) => p.id === quem?.id) ? quem?.id : ''} onChange={(e) => e.target.value && escolher(e.target.value)}>
          <option value="">{botoes.length ? 'Outra pessoa' : 'Escolha a pessoa'}</option>
          {lista.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// ───────────────────────────────────────────── fora da faixa, ou fora do tempo ─────────────────────────────────────────────

function Ver<A extends AvisoComRef>({
  m,
  aoMudar,
  avisar,
  painel,
  titulo,
  erro,
  gente,
  aoConcluir,
  pe,
}: Comum<A> & { painel: PainelDaMedida; titulo: string; erro: string; gente: Gente; aoConcluir: AoConcluir; pe: ReactNode }) {
  const equipamento = painel.alvo === 'aparelho' ? painel : null;
  const x = painel.alvo === 'esfriamento' ? painel.esfriamento : null;
  // Outra pessoa respondeu enquanto o quadro estava aberto: ele mostra o que ela anotou.
  const [jaTinhaSaido] = useState(m.saiu);
  const saiuAgora = m.saiu && !jaTinhaSaido;
  const { reler } = m;
  useEffect(() => {
    if (saiuAgora) reler();
  }, [saiuAgora, reler]);

  const daComida = { ...gente, m, aoMudar, avisar };
  return (
    <Quadro titulo={titulo} pe={pe}>
      <div className="k-dcorpo">
        {erro && <NaoLi motivo={`${erro} O que está aqui é da leitura de antes.`} tentar={() => reler()} />}
        {equipamento && (
          <>
            <Dito tom={TOM_DA_FAIXA[equipamento.topo.tom]} titulo={equipamento.topo.titulo}>
              {equipamento.topo.texto}
            </Dito>
            {equipamento.conferir.length > 0 && (
              <section>
                <h3>O que conferir</h3>
                <ul>
                  {equipamento.conferir.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </section>
            )}
            {equipamento.comida && (
              <AComida
                key={equipamento.comida.medidaId}
                {...daComida}
                titulo="E a comida que estava dentro?"
                comida={equipamento.comida}
                feito={equipamento.comida.feito}
                de={{ medidaId: equipamento.comida.medidaId }}
                aoAnotar={() => reler()}
              />
            )}
          </>
        )}
        {x && (
          <>
            <Dito tom={TOM_DO_QUE_ESFRIA[x.situacao]} titulo={x.resta}>
              {`${x.alvo}. ${x.texto}`}
            </Dito>
            {x.comida && (
              <AComida key={x.id} {...daComida} titulo="O que foi feito com a comida?" comida={x.comida} feito={null} de={{ esfriamentoId: x.id }} aoAnotar={(texto) => aoConcluir('Anotado', texto, 'info')} />
            )}
          </>
        )}
      </div>
    </Quadro>
  );
}

/** O que a regra diz e o que a pessoa fez. O Regem não manda usar nem jogar nada fora, e não diz que a comida está boa (SA-6). */
function AComida<A extends AvisoComRef>({
  m,
  aoMudar,
  avisar,
  titulo,
  comida,
  feito,
  de,
  aoAnotar,
  ...gente
}: Comum<A> & Gente & { titulo: string; comida: Comida; feito: string | null; de: ComidaDe; aoAnotar: (texto: string) => void }) {
  const [porta] = useState<PortaDoKds>(m.porta);
  const { enviando, decidir } = useDecisao(porta, de);
  const [erro, setErro] = useState('');
  const naTela = useAberto();
  const { quem } = gente;

  async function anotar(destino: DestinoDaComida) {
    if (enviando) return;
    if (!quem) return setErro('Falta dizer quem está respondendo.');
    setErro('');
    const r = await decidir({ destino, quemId: quem.id });
    if (!r) return;
    if ('motivo' in r) {
      if (r.releia) aoMudar();
      if (naTela.current && !r.releia) return setErro(r.motivo);
      avisar(r.motivo, true);
      if (naTela.current) m.fechar();
      return;
    }
    m.disseQuemE(quem.id);
    if (naTela.current) aoAnotar(r.texto);
    else avisar(r.texto);
  }

  return (
    <section>
      <h3>{titulo}</h3>
      <p>{comida.regra.texto}</p>
      {comida.regra.fontes.map((f) => (
        <p key={f} className="k-nota">
          {f}
        </p>
      ))}
      <p>{comida.quemDecide}</p>
      {feito && (
        <div role="status">
          <Dito tom="info" titulo="Já anotado">
            {feito}
          </Dito>
        </div>
      )}
      <QuemFoi rotulo="Quem está respondendo" gente={gente} aoEscolher={() => setErro('')} />
      <div className="k-destinos" role="group" aria-label="O que foi feito com a comida">
        {comida.destinos.map((d) => (
          <button key={d.id} type="button" className="k-bt" disabled={!!enviando} onClick={() => void anotar(d.id as DestinoDaComida)}>
            {enviando === d.id ? 'Um instante…' : d.nome}
          </button>
        ))}
      </div>
      {erro && (
        <p role="alert" className="k-erro-texto">
          {erro}
        </p>
      )}
    </section>
  );
}

// ───────────────────────────────────────────── as peças ─────────────────────────────────────────────

/** O que o quadro diz de uma medida: a cor só na barra e no título. */
function Dito({ tom, titulo, children }: { tom: TomDoDito; titulo?: string; children?: ReactNode }) {
  return (
    <div className="k-dito" data-tom={tom}>
      {titulo && <b>{titulo}</b>}
      {children && <span>{children}</span>}
    </div>
  );
}

function NaoLi({ motivo, tentar }: { motivo: string; tentar: () => void }) {
  return (
    <div role="alert">
      <Dito tom="aviso">
        {motivo}
        <span className="k-acoes">
          <button type="button" className="k-bt" onClick={tentar}>
            Tentar de novo
          </button>
        </span>
      </Dito>
    </div>
  );
}

export function Quadro({ titulo, largo = false, classe = '', aoEnviar, pe, children }: { titulo: string; largo?: boolean; classe?: string; aoEnviar?: () => void; pe: ReactNode; children: ReactNode }) {
  const id = useId();
  const cabeca = useRef<HTMLHeadingElement>(null);
  // O quadro que não tem campo põe o foco no título: o Enter de quem acabou de digitar não aperta nenhum botão.
  useEffect(() => {
    if (largo) return;
    const t = setTimeout(() => cabeca.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, [largo, titulo]);
  return (
    <>
      <div className="k-fundo" aria-hidden="true" />
      <form
        className={`k-dialogo k-medida${largo ? ' larga' : ''}${classe ? ` ${classe}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onSubmit={(e) => {
          e.preventDefault();
          aoEnviar?.();
        }}
      >
        <h2 id={id} ref={cabeca} tabIndex={-1}>
          {titulo}
        </h2>
        {children}
        <div className="k-gpe">{pe}</div>
      </form>
    </>
  );
}
