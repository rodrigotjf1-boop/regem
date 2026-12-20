'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiConvocacao, apiOferta, type GavetaDeConvocar, type OfertaVista, type ResultadoDeConvocar } from '@/lib/api-convocacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import { Dado, Faixa, ListaDeConferencias, MandarPeloWhatsapp, PreviaDaMensagem, Secao } from './pecas';

// "CONVOCAR" (frente 3 da contratação, fase 7; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Convocação",
// seção 3, linhas 3868–3947): no turno oferecido, quem disse que pode; o que o Regem confere (a admissão, a antecedência, as
// férias, a idade, o piso, as regras da Escala, a repetição); a mensagem que vai; o motivo da repetição (fica gravado) e o
// "Convocar a Ana". Tudo como o servidor devolve (V74): a tela não confere nada sozinha. A chave da tentativa vale até dar
// certo (a repetição do mesmo toque devolve o que a 1ª gravou — V149); trocar a pessoa começa uma tentativa nova.

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'pronto'; gaveta: GavetaDeConvocar }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'erro'; motivo: string };

const RECUSA_QUE_NAO_E_FALHA = [400, 403, 404, 409];

export function GavetaConvocar({
  alocacaoId,
  ofertaId,
  aoFechar,
  aoConvocado,
}: {
  alocacaoId: string;
  ofertaId: string;
  aoFechar: () => void;
  /** A convocação foi gravada: a Escala relê. */
  aoConvocado: (r: ResultadoDeConvocar) => void;
}) {
  const [oferta, setOferta] = useState<OfertaVista | null>(null);
  const [erroDaOferta, setErroDaOferta] = useState<string | null>(null);
  const [pessoaId, setPessoaId] = useState<string | null>(null);
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [motivo, setMotivo] = useState('');
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState<ResultadoDeConvocar | null>(null);
  const chave = useRef<string | null>(null);
  const lerOferta = useRef(soAMaisNova()).current;
  const lerGaveta = useRef(soAMaisNova()).current;

  const carregarOferta = useCallback(() => {
    setErroDaOferta(null);
    lerOferta(
      () => apiOferta.ver(ofertaId),
      (o) => {
        setOferta(o);
        setPessoaId((atual) => (atual && o.quemPode.some((p) => p.colaboradorId === atual) ? atual : (o.quemPode[0]?.colaboradorId ?? null)));
      },
      (e) => setErroDaOferta(e instanceof Error ? e.message : 'Não deu para ler o turno oferecido.'),
    );
  }, [lerOferta, ofertaId]);

  const carregar = useCallback(() => {
    if (!pessoaId) return;
    setEstado({ tipo: 'carregando' });
    lerGaveta(
      () => apiConvocacao.conferir(alocacaoId, pessoaId),
      (gaveta) => setEstado({ tipo: 'pronto', gaveta }),
      (e) => {
        if (e instanceof ApiError && RECUSA_QUE_NAO_E_FALHA.includes(e.status)) setEstado({ tipo: 'aviso', texto: e.message });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [lerGaveta, alocacaoId, pessoaId]);

  useEffect(() => {
    carregarOferta();
  }, [carregarOferta]);

  useEffect(() => {
    // Outra pessoa: outra tentativa (a chave e o motivo são dela).
    chave.current = null;
    setMotivo('');
    carregar();
  }, [carregar]);

  async function convocar() {
    if (estado.tipo !== 'pronto' || !pessoaId) return;
    const g = estado.gaveta;
    chave.current ??= uuid();
    setGravando(true);
    try {
      const r = await apiConvocacao.convocar({
        alocacaoId,
        colaboradorId: pessoaId,
        chave: chave.current,
        ...(g.pedeMotivo ? { motivoRepeticao: motivo.trim() } : {}),
      });
      setFeito(r);
      aoConvocado(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para convocar. Tente de novo.');
      // A recusa do servidor (a conferência mudou, o turno ganhou pessoa, já tem convocação): relê o estado de agora.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        chave.current = null;
        carregar();
      }
    } finally {
      setGravando(false);
    }
  }

  const g = estado.tipo === 'pronto' ? estado.gaveta : null;
  const quemPode = oferta?.quemPode ?? [];
  const motivoOk = !g?.pedeMotivo || (motivo.trim().length >= 3 && motivo.trim().length <= 500);
  const titulo = g?.turno.funcao ? `Convocar · ${g.turno.funcao.toLocaleLowerCase('pt-BR')}` : 'Convocar';

  return (
    <Gaveta
      titulo={titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          {(g || feito) && (
            <p className={`m-0 mr-auto min-w-0 flex-1 basis-48 self-center text-sm ${texto2}`} role="status">
              {feito ? feito.estado : g!.mensagem}
            </p>
          )}
          {feito || g?.recusa ? (
            <Button type="button" onClick={aoFechar}>
              Fechar
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={aoFechar}>
                Cancelar
              </Button>
              <Button type="button" disabled={!g?.pode || !motivoOk || gravando} onClick={() => void convocar()}>
                {gravando ? 'Convocando…' : (g?.botao ?? 'Convocar')}
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-5 text-sm">
        {!oferta && !erroDaOferta && <SkeletonList rows={4} />}
        {erroDaOferta && (
          <div className="space-y-3">
            <Faixa tom="critico" titulo="Não deu para ler quem disse que pode." alerta>
              <span className={`block ${texto2}`}>{erroDaOferta}</span>
            </Faixa>
            <Button type="button" variant="outline" size="sm" onClick={carregarOferta}>
              Tentar de novo
            </Button>
          </div>
        )}
        {oferta && quemPode.length === 0 && (
          <Faixa tom="aviso" titulo="Ninguém disse que pode este turno ainda">
            Quando alguém tocar em &quot;Posso&quot;, a pessoa aparece aqui para convocar.
          </Faixa>
        )}

        {feito && (
          <div className="space-y-3">
            <Faixa tom={feito.envio === 'enviado' || feito.envio === 'reservado' ? 'ok' : 'aviso'} titulo="Convocação mandada">
              {feito.resumo ?? feito.estado}
            </Faixa>
            {feito.envio !== 'enviado' && feito.envio !== 'reservado' && <MandarPeloWhatsapp motivo={feito.motivo} waMe={feito.waMe} />}
            <p className={`m-0 ${texto2}`}>
              A resposta aparece em{' '}
              <Link href="/contratacao?parte=convocacoes" className="font-semibold underline underline-offset-2">
                Pessoas › Contratação › Convocações
              </Link>
              .
            </p>
          </div>
        )}

        {!feito && quemPode.length > 1 && (
          <fieldset className="m-0 min-w-0 space-y-2 border-0 p-0">
            <legend className="mb-1 font-display text-sm font-bold">Quem convocar</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {quemPode.map((p) => (
                <label
                  key={p.colaboradorId}
                  htmlFor={`convocar-pessoa-${p.colaboradorId}`}
                  className={cn(
                    'flex min-h-11 min-w-0 cursor-pointer items-center gap-2 break-words rounded-lg border px-3 py-2',
                    pessoaId === p.colaboradorId ? 'border-primary bg-primary/10' : 'border-border',
                  )}
                >
                  <input
                    id={`convocar-pessoa-${p.colaboradorId}`}
                    type="radio"
                    name="convocar-pessoa"
                    className="h-4 w-4 flex-none"
                    checked={pessoaId === p.colaboradorId}
                    onChange={() => setPessoaId(p.colaboradorId)}
                  />
                  <span className="min-w-0">{p.nome}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {!feito && pessoaId && estado.tipo === 'carregando' && <SkeletonList rows={4} />}
        {!feito && estado.tipo === 'aviso' && (
          <Faixa tom="aviso" titulo="Não dá para convocar agora">
            {estado.texto}{' '}
            <Link href="/contratacao?parte=convocacoes" className="font-semibold underline underline-offset-2">
              Ver as convocações
            </Link>
          </Faixa>
        )}
        {!feito && estado.tipo === 'erro' && (
          <div className="space-y-3">
            <Faixa tom="critico" titulo="Não deu para conferir a convocação agora." alerta>
              {estado.motivo ? <span className={`block ${texto2}`}>{estado.motivo}</span> : null}
            </Faixa>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </div>
        )}

        {!feito && g && (
          <>
            {g.recusa && (
              <Faixa tom="critico" titulo="O Regem recusa esta convocação" alerta>
                {g.recusa}
              </Faixa>
            )}
            {g.aviso && <Faixa tom="aviso" titulo="A convocação pode não sair sozinha">{g.aviso}</Faixa>}
            <Secao id="convocar-turno" titulo="O turno" extra={<Selo tom={g.recusa ? 'critico' : 'info'}>{g.turno.titulo}</Selo>}>
              <dl className="m-0 space-y-1.5">
                <Dado rotulo="Horário">{g.turno.horario}</Dado>
                <Dado rotulo="Antecedência">{g.antecedencia}</Dado>
                <Dado rotulo="Quem disse que pode">
                  {g.quemDissePode.length ? (
                    <span className="block space-y-0.5">
                      {g.quemDissePode.map((q) => (
                        <span key={q.colaboradorId} className="block">
                          {q.texto}
                        </span>
                      ))}
                    </span>
                  ) : (
                    'Ninguém ainda'
                  )}
                </Dado>
              </dl>
            </Secao>
            <Secao id="convocar-confere" titulo="O que o Regem confere">
              <ListaDeConferencias linhas={g.linhas} />
            </Secao>
            {g.pode && (
              <Secao id="convocar-mensagem" titulo="A mensagem que vai">
                <PreviaDaMensagem texto={g.mensagemQueVai.texto} botoes={g.mensagemQueVai.botoes} />
                <p className={`m-0 text-xs ${texto2}`}>{g.mensagemQueVai.nota}</p>
              </Secao>
            )}
            {g.pedeMotivo && (
              <Secao id="convocar-motivo" titulo="O motivo da repetição">
                <Label htmlFor="convocar-motivo-texto">{g.perguntaDoMotivo}</Label>
                <textarea
                  id="convocar-motivo-texto"
                  value={motivo}
                  maxLength={500}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ex.: reforço do verão; é a única da função que pode à noite"
                  className="min-h-[88px] w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                {g.notaDoMotivo && <p className={`m-0 text-xs ${texto2}`}>{g.notaDoMotivo}</p>}
              </Secao>
            )}
          </>
        )}
      </div>
    </Gaveta>
  );
}
