'use client';

import { useCallback, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCancelamentos } from '@/lib/api-cancelamentos';
import { PEDE_RELER, type AcaoDaGaveta, type BotaoDaGaveta, type Feito, type GavetaDoCancelamento as DoServidor } from '@/lib/cancelamentos-para-contestar';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { DeixarParaLa, JaContestei, OAplicativoRespondeu, ODinheiroVoltou, OQueOAplicativoDiz } from './dialogos';
import { ID_DA_LISTA, TOM_DO_CHIP } from './lista-dos-cancelamentos';

// A GAVETA DE CADA CANCELAMENTO: por que dá ou não dá, a prova com a hora de cada passo, o texto para copiar e o que a pessoa já fez. O texto pode
// mudar antes de copiar; o que ela escreve fica só aqui. Nada vai ao iFood nem à 99.

const NAO_DEU = 'Não consegui abrir este pedido agora.';
type ComDialogo = 'contestei' | 'largar' | 'motivo' | 'respondeu' | 'voltou';
const PERGUNTA: ReadonlySet<AcaoDaGaveta> = new Set<AcaoDaGaveta>(['contestei', 'largar', 'motivo', 'respondeu', 'voltou']);

/** A resposta que não chegou, ou a falha de dentro: não se sabe se guardou. */
const semResposta = (e: unknown): boolean => !(e instanceof ApiError) || e.status === 0 || e.status >= 500;

/** O envio: a frase do servidor vira o aviso, o que mudou no meio lê de novo, e a recusa fica no diálogo. */
function useEnvioDoPasso({ aoFeito, reler }: { aoFeito: (r: Feito) => void; reler: () => void }) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const emCurso = useRef(false);
  /** `true`: acabou, com ou sem gravar, e o diálogo pode fechar. */
  const mandar = async (chamar: () => Promise<Feito>): Promise<boolean> => {
    if (emCurso.current) return false;
    emCurso.current = true;
    setEnviando(true);
    setErro('');
    try {
      const r = await chamar();
      toast.success(r.frase, 6000);
      aoFeito(r);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        toast.error(handleApiError(e, 'Mudou enquanto você olhava. Confira de novo.'), 9000);
        reler();
        return true;
      }
      setErro(semResposta(e) ? 'Não consegui falar com o Regem. Toque de novo: o que já foi guardado não se repete.' : handleApiError(e, 'Não deu certo agora. Tente de novo.'));
      return false;
    } finally {
      emCurso.current = false;
      setEnviando(false);
    }
  };
  return { enviando, erro, setErro, mandar };
}
export type EnvioDoPasso = ReturnType<typeof useEnvioDoPasso>;

export function GavetaDoCancelamento({ id, aoFechar, aoMudar }: { id: string; aoFechar: () => void; aoMudar: () => void }) {
  const buscar = useCallback(() => apiCancelamentos.abrir(id), [id]);
  const { l, carregar, trocar } = useLeitura(buscar, 0, NAO_DEU);
  if (l.tipo !== 'ok')
    return (
      <Gaveta titulo="Cancelamento" aoFechar={aoFechar} voltarPara={ID_DA_LISTA}>
        {l.tipo === 'lendo' ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo o pedido
            </p>
            <SkeletonList rows={3} />
          </div>
        ) : (
          <Falhou msg={l.msg} tentar={carregar} />
        )}
      </Gaveta>
    );
  return (
    <Aberta
      g={l.v}
      velha={l.velha}
      reler={() => {
        carregar();
        aoMudar();
      }}
      aoFeito={(r) => {
        trocar(r.gaveta);
        aoMudar();
      }}
      aoFechar={aoFechar}
    />
  );
}

function Aberta({ g, velha, reler, aoFeito, aoFechar }: { g: DoServidor; velha?: string; reler: () => void; aoFeito: (r: Feito) => void; aoFechar: () => void }) {
  const [dialogo, setDialogo] = useState<ComDialogo | null>(null);
  const envio = useEnvioDoPasso({ aoFeito, reler });
  // O texto que a pessoa mudou vale até o servidor mandar outro: o motivo dito troca o texto inteiro.
  const [mudado, setMudado] = useState<{ de: string; para: string } | null>(null);
  const doServidor = g.texto;
  const texto = doServidor !== null && mudado?.de === doServidor ? mudado.para : (doServidor ?? '');

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Texto copiado.');
    } catch {
      toast.error('Não deu para copiar daqui. Selecione o texto e copie pelo menu do aparelho.');
    }
  };
  const agir = (acao: AcaoDaGaveta) => {
    envio.setErro('');
    if (acao === 'copiar') return void copiar();
    if (PERGUNTA.has(acao)) return setDialogo(acao as ComDialogo);
    void envio.mandar(() => (acao === 'cinza' ? apiCancelamentos.motivo(g.id, 'cinza', g.versao) : apiCancelamentos.desfazer(g.id, g.versao)));
  };
  // O que resolve fica por último, onde o polegar alcança.
  const botoes: BotaoDaGaveta[] = [...g.botoes].sort((a, b) => Number(!!a.principal) - Number(!!b.principal));
  const doDialogo = { g, envio, aoFechar: () => setDialogo(null) };

  return (
    <>
      <Gaveta
        titulo={g.titulo}
        aoFechar={aoFechar}
        voltarPara={ID_DA_LISTA}
        rodape={
          botoes.length > 0 &&
          botoes.map((b) => (
            <Button key={b.rotulo} type="button" variant={b.principal ? 'default' : 'outline'} className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => agir(b.acao)}>
              {b.rotulo}
            </Button>
          ))
        }
      >
        <div className="space-y-4">
          <p className={`break-words text-sm ${texto2}`}>{g.sub}</p>
          {velha && <Falhou msg={velha} tentar={reler} />}
          <Faixa tom={TOM_DO_CHIP[g.topo.tom]} titulo={g.topo.titulo}>
            {g.topo.texto}
          </Faixa>
          {!dialogo && envio.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
              {envio.erro}
            </p>
          )}
          <Secao titulo={g.porque.titulo}>
            <p className="break-words text-sm">{g.porque.texto}</p>
          </Secao>
          {g.andamento.length > 0 && (
            <Secao titulo="O andamento">
              <Pares>
                {g.andamento.map(([rotulo, valor]) => (
                  <Par key={rotulo} rotulo={rotulo}>
                    {valor}
                  </Par>
                ))}
              </Pares>
            </Secao>
          )}
          {g.prova.length > 0 && (
            <Secao titulo="A prova, pelo que o Regem gravou">
              <ol className="space-y-1 text-sm">
                {g.prova.map(([hora, oQue], i) => (
                  <li key={`${i} ${hora}`} className="flex flex-wrap gap-x-3">
                    <span className="whitespace-nowrap font-mono">{hora}</span>
                    <span className="min-w-0 flex-1 basis-40 break-words">{oQue}</span>
                  </li>
                ))}
              </ol>
            </Secao>
          )}
          {doServidor !== null && (
            <Secao titulo="O texto">
              <div className="space-y-1">
                <Label htmlFor="cancelamento-texto">Pode mudar antes de copiar</Label>
                <textarea id="cancelamento-texto" rows={9} value={texto} onChange={(e) => setMudado({ de: doServidor, para: e.target.value })} className={AREA_DE_TEXTO} />
              </div>
            </Secao>
          )}
          {g.passos && (
            <Secao titulo={g.passos.titulo}>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {g.passos.itens.map((x) => (
                  <li key={x} className="break-words">
                    {x}
                  </li>
                ))}
              </ol>
              {g.passos.dica && <p className={`break-words text-sm ${texto2}`}>{g.passos.dica}</p>}
            </Secao>
          )}
        </div>
      </Gaveta>
      {dialogo === 'contestei' && <JaContestei {...doDialogo} />}
      {dialogo === 'largar' && <DeixarParaLa {...doDialogo} />}
      {dialogo === 'motivo' && <OQueOAplicativoDiz {...doDialogo} />}
      {dialogo === 'respondeu' && <OAplicativoRespondeu {...doDialogo} />}
      {dialogo === 'voltou' && <ODinheiroVoltou {...doDialogo} />}
    </>
  );
}
