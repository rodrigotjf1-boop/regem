'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiOferta, type PreviaDaOferta, type ResultadoDaOferta } from '@/lib/api-convocacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Dado, Faixa, MandarPeloWhatsapp, PreviaDaMensagem, Secao, Sinal } from './pecas';

// "OFERECER AOS INTERMITENTES" (frente 3 da contratação, fase 6; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Convocação", seção 1, linhas 3799–3837): o turno, o prazo, quem recebe o aviso, a mensagem e o custo — tudo como a
// prévia do servidor devolve (V74). "Oferecer o turno" grava e manda; o que não saiu pelo WhatsApp da loja volta com o
// motivo e o `wa.me` de cada pessoa, e a gaveta mostra antes de fechar. O "posso" é só um sinal: ninguém fica convocado.

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'pronto'; previa: PreviaDaOferta }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'erro'; motivo: string };

export function GavetaOferecer({
  alocacaoId,
  aoFechar,
  aoOferecido,
}: {
  alocacaoId: string;
  aoFechar: () => void;
  /** O turno foi oferecido: a Escala relê e mostra a faixa. */
  aoOferecido: (r: ResultadoDaOferta) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState<ResultadoDaOferta | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    ler(
      () => apiOferta.previa(alocacaoId),
      (previa) => setEstado({ tipo: 'pronto', previa }),
      (e) => {
        // O turno de outra loja, sem o módulo, já oferecido: a resposta do servidor diz o porquê (não é falha de leitura).
        if (e instanceof ApiError && [400, 403, 404, 409].includes(e.status)) setEstado({ tipo: 'aviso', texto: e.message });
        else setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' });
      },
    );
  }, [ler, alocacaoId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  async function oferecer() {
    setGravando(true);
    try {
      const r = await apiOferta.oferecer(alocacaoId);
      setFeito(r);
      aoOferecido(r);
    } catch (e) {
      // A recusa do servidor (a antecedência, ninguém para receber, já oferecido): a gaveta relê e mostra o estado de agora.
      toast.error(e instanceof Error ? e.message : 'Não deu para oferecer o turno. Tente de novo.');
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) carregar();
    } finally {
      setGravando(false);
    }
  }

  const previa = estado.tipo === 'pronto' ? estado.previa : null;
  const naoSairam = feito ? feito.envios.filter((e) => e.resultado !== 'enviado') : [];

  return (
    <Gaveta
      titulo="Oferecer aos intermitentes"
      aoFechar={aoFechar}
      rodape={
        feito ? (
          <Button type="button" onClick={aoFechar}>
            Fechar
          </Button>
        ) : (
          <>
            {previa && (
              <p className={`m-0 mr-auto min-w-0 flex-1 basis-48 self-center text-sm ${texto2}`} role="status">
                {previa.rodape}
              </p>
            )}
            <Button type="button" variant="outline" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button type="button" disabled={!previa?.podeOferecer || gravando} onClick={() => void oferecer()}>
              {gravando ? 'Oferecendo…' : 'Oferecer o turno'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5 text-sm">
        {estado.tipo === 'carregando' && <SkeletonList rows={4} />}
        {estado.tipo === 'aviso' && <Faixa tom="aviso" titulo="Não dá para oferecer este turno">{estado.texto}</Faixa>}
        {estado.tipo === 'erro' && (
          <div className="space-y-3">
            <Faixa tom="critico" titulo="Não deu para ler o turno agora." alerta>
              {estado.motivo ? <span className={`block ${texto2}`}>{estado.motivo}</span> : null}
            </Faixa>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </div>
        )}

        {feito && (
          <div className="space-y-3">
            <Faixa tom="ok" titulo="Turno oferecido">
              {feito.faixa}
            </Faixa>
            {naoSairam.length > 0 && (
              <Secao id="oferecer-nao-sairam" titulo="Mande pelo seu WhatsApp" extra={<Selo tom="aviso">{naoSairam.length}</Selo>}>
                <ul className="m-0 list-none space-y-3 p-0">
                  {naoSairam.map((e) => (
                    <li key={e.colaboradorId}>
                      <MandarPeloWhatsapp nome={e.nome} motivo={e.motivo} waMe={e.waMe} />
                    </li>
                  ))}
                </ul>
              </Secao>
            )}
          </div>
        )}

        {previa && !feito && (
          <>
            {previa.bloqueio && (
              <Faixa tom="critico" titulo="O Regem não oferece este turno" alerta>
                {previa.bloqueio}
              </Faixa>
            )}
            {previa.aviso && <Faixa tom="aviso" titulo="O aviso pode não sair sozinho">{previa.aviso}</Faixa>}
            <Secao id="oferecer-turno" titulo="O turno" extra={<Selo tom="info">{previa.turno.titulo}</Selo>}>
              <dl className="m-0 space-y-1.5">
                <Dado rotulo="Dia">{previa.turno.dia}</Dado>
                <Dado rotulo="Horário">{previa.turno.horario}</Dado>
                {previa.turno.funcao && <Dado rotulo="Função">{previa.turno.funcao}</Dado>}
                <Dado rotulo="Antecedência">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {previa.antecedencia.texto}
                    <Sinal ok={previa.antecedencia.ok === true ? true : previa.antecedencia.ok === false ? false : 'aviso'} />
                  </span>
                </Dado>
              </dl>
            </Secao>
            <Secao id="oferecer-prazo" titulo="O prazo" extra={<Selo>proposta</Selo>}>
              <p className="m-0 break-words">{previa.prazo.texto}</p>
            </Secao>
            <Secao id="oferecer-quem" titulo="Quem recebe o aviso" extra={<Selo tom="info">{previa.quemRecebe.length}</Selo>}>
              {previa.quemRecebe.length > 0 ? (
                <ul className="m-0 list-none space-y-2 p-0">
                  {previa.quemRecebe.map((p) => (
                    <li key={p.colaboradorId} className="flex min-w-0 items-start gap-2">
                      <Sinal ok={p.temCelular ? true : 'aviso'} />
                      <span className="min-w-0 flex-1 break-words">
                        <b className="block">{p.nome}</b>
                        <span className={`block text-xs ${texto2}`}>{p.detalhe}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={`m-0 ${texto2}`}>Ninguém recebe o aviso.</p>
              )}
              <p className={`m-0 text-xs ${texto2}`}>{previa.nota}</p>
            </Secao>
            <Secao id="oferecer-mensagem" titulo="A mensagem">
              <PreviaDaMensagem texto={previa.mensagem} botoes={previa.botoes} />
              <p className={`m-0 text-xs ${texto2}`}>{previa.custo}</p>
            </Secao>
          </>
        )}
      </div>
    </Gaveta>
  );
}
