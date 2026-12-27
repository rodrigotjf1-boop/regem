'use client';

import { useEffect, useId, useState } from 'react';
import { Copy } from 'lucide-react';
import { MarcarAlergenos, SimNaoGrupo } from '@/components/alergenos/marcar-alergenos';
import { PerguntaDoAlcool } from '@/components/alergenos/pergunta-do-alcool';
import { BOTAO_DO_PE, Faixa, Marca, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiAlimentos } from '@/lib/api-alimentos';
import {
  alvosDoRotulo,
  comALeitura,
  conferenciaDoInsumo,
  contemPelosInsumos,
  corpoDoPrato,
  deOndeVemOAlcool,
  deOndeVemOCru,
  diferencasDaFoto,
  formularioDoPrato,
  linhaDoInsumo,
  linhaSemEstoque,
  seguraOPrato,
  topoDoPrato,
  type AvisosDoCardapio,
  type MarcaEscrita,
  type PratoDosAvisos,
} from '@/lib/avisos-ao-cliente';
import { toast } from '@/lib/toast';
import { ConferirRotulo, DiferencasDaFoto } from './conferir-rotulo';
import { FotosDoRotulo, useFotosDoRotulo } from './fotos-do-rotulo';
import { porQueNaoConfere, porQueNaoMuda, Resposta, useAberto } from './pecas-dos-avisos';

// A GAVETA DO PRATO, em Avisos ao cliente e no editor do produto (protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-8 e SA-9): de
// onde vem cada aviso, as duas marcas, o texto que o cliente lê e o ajuste do próprio prato. Conferir o rótulo de um insumo não fecha a
// gaveta nem mexe no que a pessoa está marcando nela.

/** Quantos insumos antes do "Ver todos". Quem tem o que conferir vem primeiro. */
const DE_INICIO = 6;

export function GavetaDoPrato({
  p,
  d,
  aoMudar,
  aoFechar,
}: {
  p: PratoDosAvisos;
  d: Pick<AvisosDoCardapio, 'asterisco' | 'nosAplicativos'>;
  /** Algo foi guardado: quem abriu a gaveta relê. */
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const alto = useId();
  const aberto = useAberto();
  // Como o prato estava quando a gaveta abriu: é com isto que se compara o que mudou, e não com a releitura.
  const [antes] = useState(p);
  const [f, setF] = useState(() => formularioDoPrato(p));
  const [conferindo, setConferindo] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  // Sem insumo do estoque por trás, o rótulo é o do próprio prato.
  const respondePorSi = !p.folhas.length && p.alcool.respondePorSi;
  const fotos = useFotosDoRotulo((l) => setF((a) => ({ ...a, ajuste: comALeitura(a.ajuste, l), alcool: l.alcool ?? a.alcool })));

  const naoConfere = porQueNaoConfere();
  const naoMuda = porQueNaoMuda();
  const alvos = alvosDoRotulo(p);
  const emAberto = alvos.filter((a) => a.falta !== null);
  const topo = topoDoPrato(p);
  const corpo = corpoDoPrato(antes, f);

  // O "Conferir" que abriu o diálogo some com a releitura: o foco não se perde, vai para o alto da gaveta.
  useEffect(() => {
    if (document.activeElement === document.body) document.getElementById(alto)?.focus();
  }, [p, alto]);

  const salvar = async () => {
    if (!corpo || salvando) return;
    setSalvando(true);
    setErro('');
    try {
      await apiAlimentos.mudarPrato(p.id, corpo);
      toast.success('Prato salvo.');
      aoMudar();
      if (aberto.current) aoFechar();
    } catch (e) {
      const motivo = handleApiError(e, 'Não consegui salvar agora. Tente de novo.');
      if (aberto.current) setErro(motivo);
      else toast.error(motivo, 9000);
    } finally {
      setSalvando(false);
    }
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText([p.texto, p.asterisco && `* ${p.asterisco}`].filter(Boolean).join('\n'));
      toast.success('Texto copiado.');
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie à mão.');
    }
  };

  return (
    <Gaveta
      titulo={p.nome}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            {corpo ? 'Cancelar' : 'Fechar'}
          </Button>
          {p.aviso !== 'ok' && emAberto.length > 0 && !naoConfere && (
            <Button type="button" variant={corpo ? 'outline' : 'default'} className={BOTAO_DO_PE} onClick={() => setConferindo(emAberto[0].itemId)}>
              Mandar a foto do rótulo
            </Button>
          )}
          {!naoMuda && (
            <Button type="button" className={BOTAO_DO_PE} disabled={!corpo || salvando || fotos.lendo} onClick={() => void salvar()}>
              {salvando ? 'Salvando…' : 'Salvar prato'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5 text-sm">
        <div id={alto} tabIndex={-1} className="outline-none">
          <Faixa tom={topo.tom} titulo={topo.titulo}>
            {topo.texto}
          </Faixa>
        </div>
        {p.seloContradiz && (
          <Faixa tom="critico" titulo={p.seloContradiz}>
            Tire o selo do produto, no cadastro dele.
          </Faixa>
        )}

        {(p.folhas.length > 0 || alvos.length > 0) && (
          <Secao titulo="De onde vem">
            <Insumos p={p} alvos={alvos} podeConferir={!naoConfere} aoConferir={setConferindo} />
            {emAberto.length > 0 && naoConfere && <p className={texto2}>{naoConfere}</p>}
          </Secao>
        )}

        <Secao titulo="As marcas">
          <ul className="divide-y divide-border">
            <LinhaDaMarca nome="Contém álcool" deOnde={deOndeVemOAlcool(p)} r={p.alcool.resposta} />
            <LinhaDaMarca nome="Cru ou mal passado" deOnde={deOndeVemOCru(p)} r={p.cru.resposta} />
          </ul>
        </Secao>

        <Secao titulo="O que o cliente lê">
          <p className="break-words rounded-md bg-secondary p-3 font-semibold">
            {p.texto}
            {p.aConferir && <span className="block font-normal">{p.aConferir}</span>}
          </p>
          {p.asterisco && (
            <>
              <p className={texto2}>No pé do cardápio, com o asterisco:</p>
              <p className="break-words rounded-md bg-secondary p-3">* {p.asterisco}</p>
              {d.asterisco.fonte && <p className={`break-words text-xs ${texto2}`}>{d.asterisco.fonte}</p>}
            </>
          )}
        </Secao>

        {d.nosAplicativos && (
          <Secao titulo="Nos aplicativos">
            <p className="break-words">{d.nosAplicativos}</p>
            <Button type="button" size="sm" variant="outline" className="gap-2" onClick={() => void copiar()}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copiar o texto
            </Button>
          </Secao>
        )}

        <Secao titulo={respondePorSi ? 'Marcar neste prato' : 'Ajustar no prato'}>
          {naoMuda ? (
            <p className={texto2}>{naoMuda}</p>
          ) : (
            <div className="space-y-5">
              <p className={texto2}>
                {respondePorSi
                  ? 'Este prato não leva insumo do estoque: quem responde ao cliente é esta marcação.'
                  : 'O ajuste só soma cuidado, como o contato no preparo. O que um insumo diz se corrige no insumo.'}
              </p>
              {respondePorSi && (
                <>
                  <FotosDoRotulo f={fotos} />
                  <DiferencasDaFoto linhas={diferencasDaFoto({ marcacao: f.ajuste, alcool: f.alcool }, fotos.lidas)} />
                </>
              )}
              {respondePorSi ? (
                <PerguntaDoAlcool valor={f.alcool} aoMudar={(alcool) => setF((a) => ({ ...a, alcool }))} />
              ) : (
                <Marca id={`${alto}-alcool`} marcada={f.alcool === 'sim'} aoMudar={(v) => setF((a) => ({ ...a, alcool: v ? 'sim' : null }))}>
                  Este prato leva álcool no preparo
                </Marca>
              )}
              <div className="space-y-1.5">
                <SimNaoGrupo rotulo="Cru ou mal passado?" valor={f.cru} aoMudar={(cru) => setF((a) => ({ ...a, cru }))} sim="Sim" nao="Não" idBase={`${alto}-cru`} />
                <p className={`text-xs ${texto2}`}>Carne ao ponto, peixe cru, gema mole, maionese de ovo cru. Leva o asterisco no nome e a frase no pé do cardápio.</p>
              </div>
              <MarcarAlergenos modo="produto" temFicha={!respondePorSi} valor={f.ajuste} aoMudar={(ajuste) => setF((a) => ({ ...a, ajuste }))} travadosContem={contemPelosInsumos(p)} />
            </div>
          )}
        </Secao>

        {erro && (
          <Faixa tom="critico" aoVivo>
            {erro}
          </Faixa>
        )}
      </div>

      {conferindo && emAberto.length > 0 && (
        <ConferirRotulo alvos={emAberto} inicio={conferindo} aoGuardar={aoMudar} aoFechar={() => setConferindo(null)} voltarPara={alto} />
      )}
    </Gaveta>
  );
}

function LinhaDaMarca({ nome, deOnde, r }: { nome: string; deOnde: string; r: MarcaEscrita }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="min-w-0 flex-1 break-words">
        <span className="block font-bold">{nome}</span>
        <span className={`block ${texto2}`}>{deOnde}</span>
      </span>
      <Resposta r={r} />
    </li>
  );
}

function Insumos({
  p,
  alvos,
  podeConferir,
  aoConferir,
}: {
  p: PratoDosAvisos;
  alvos: ReturnType<typeof alvosDoRotulo>;
  podeConferir: boolean;
  aoConferir: (itemId: string) => void;
}) {
  const [todos, setTodos] = useState(false);
  const semEstoque = p.folhas.filter((f) => !f.itemId);
  // O que está em aberto nunca fica atrás do "Ver todos".
  const primeiros = Math.max(DE_INICIO, alvos.filter((a) => a.falta !== null).length);
  const total = alvos.length + semEstoque.length;
  return (
    <>
      <ul className="divide-y divide-border">
        {(todos ? alvos : alvos.slice(0, primeiros)).map((a) => {
          const conferencia = conferenciaDoInsumo(a);
          const acao = seguraOPrato(a) ? 'Conferir' : 'Responder';
          return (
            <li key={a.itemId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <span className="min-w-0 flex-1 basis-56 break-words">
                <span className="block font-bold">{a.nome}</span>
                <span className="block">{linhaDoInsumo(a)}</span>
                {conferencia && <span className={`block text-xs ${texto2}`}>{conferencia}</span>}
              </span>
              {a.falta === null ? (
                <Selo tom="ok">{a.marcacao ? 'Conferido' : 'Respondido'}</Selo>
              ) : podeConferir ? (
                <Button type="button" size="sm" variant="outline" aria-label={`${acao}: ${a.nome}`} onClick={() => aoConferir(a.itemId)}>
                  {acao}
                </Button>
              ) : (
                <Selo tom={seguraOPrato(a) ? 'aviso' : 'neutro'}>{seguraOPrato(a) ? 'Falta conferir' : 'Falta responder'}</Selo>
              )}
            </li>
          );
        })}
        {(todos || alvos.length <= primeiros) &&
          semEstoque.map((f, i) => (
            <li key={`${f.nome}-${i}`} className="break-words py-2.5">
              <span className="block font-bold">{f.nome}</span>
              <span className="block">{linhaSemEstoque(p, f)}</span>
            </li>
          ))}
      </ul>
      {alvos.length > primeiros && (
        <Button type="button" size="sm" variant="outline" aria-expanded={todos} onClick={() => setTodos(!todos)}>
          {todos ? 'Mostrar menos' : `Ver todos os ${total}`}
        </Button>
      )}
    </>
  );
}
